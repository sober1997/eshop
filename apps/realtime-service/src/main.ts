import { z } from 'zod';
import {
  httpEnv,
  jwtEnv,
  kafkaEnv,
  loadEnv,
  mongoEnv,
  redisEnv,
} from '@packages/libs/config';
import { topics } from '@packages/libs/events';
import {
  createProducer,
  keepConsumerRunning,
  type EventHandler,
} from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import { authenticateToken } from '@packages/middleware/isAuthenticated';
import { createRealtimeServer, type Identity } from './server';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  ...kafkaEnv,
  PORT: z.coerce.number().int().default(6008),
  // Days of stats a vendor's dashboard gets when it connects.
  SNAPSHOT_DAYS: z.coerce.number().int().min(1).max(90).default(7),
});

const { app, logger, registry } = createServiceApp({
  service: 'realtime-service',
  corsOrigins: config.CORS_ORIGINS,
  parseBody: false,
  readinessChecks: {
    // The Redis adapter is what connects replicas; without it a replica
    // would only reach its own sockets. Kafka does not gate readiness:
    // clients can still connect, and pushes resume when it is back.
    redis: () => redis.ping(),
    // Subscribed to the other replicas' broadcasts.
    adapter: () => realtime.ready(),
  },
});
finishServiceApp(app);

const server = startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  beforeClose: () => {
    // Tell clients to reconnect (to another replica) instead of waiting
    // for the connection to time out.
    void realtime.io.close();
  },
  onShutdown: async () => {
    await consumer.stop();
    await producer.disconnect();
    await Promise.all([
      prisma.$disconnect(),
      pub.quit(),
      sub.quit(),
      redis.quit(),
    ]);
  },
});

const authenticate = async (token: string | undefined): Promise<Identity> => {
  const { claims, account } = await authenticateToken(token);
  if (claims.role === 'seller') {
    const shop = (account as { shop?: { id: string } | null }).shop;
    return { role: 'seller', sellerId: claims.sub, shopId: shop?.id };
  }
  return { role: claims.role, userId: claims.sub };
};

const pub = redis.duplicate();
const sub = redis.duplicate();
const realtime = createRealtimeServer(server, {
  authenticate,
  recentStats: async (shopId) => {
    const since = new Date(Date.now() - (config.SNAPSHOT_DAYS - 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rows = await prisma.shop_daily_stats.findMany({
      where: { shopId, day: { gte: since } },
      orderBy: { day: 'asc' },
    });
    return rows.map((r) => ({
      day: r.day,
      ordersPlaced: Number(r.ordersPlaced),
      unitsOrdered: Number(r.unitsOrdered),
      grossCents: Number(r.grossCents),
      ordersPaid: Number(r.ordersPaid),
      revenueCents: Number(r.revenueCents),
      ordersCancelled: Number(r.ordersCancelled),
    }));
  },
  logger,
  registry,
  redis: { pub, sub },
  corsOrigins: config.CORS_ORIGINS,
});

// Every replica joins one consumer group, so each event is handled by one
// replica; its emit reaches the sockets on all replicas through the Redis
// adapter. Messages are absolute values (a status, a day's totals), so a
// redelivered event re-sends the same numbers: harmless, no dedupe needed.
const push: EventHandler = async (event) => {
  realtime.publish(event);
};
const producer = createProducer();
const consumer = keepConsumerRunning({
  groupId: 'realtime',
  topics: [topics.orders, topics.payments, topics.analytics],
  handlers: {
    OrderPlaced: push,
    OrderPaid: push,
    OrderCancelled: push,
    ShopOrderStatusChanged: push,
    PaymentFailed: push,
    ShopStatsUpdated: push,
  },
  producer,
  logger,
  registry,
});
