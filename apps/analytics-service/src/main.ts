import { z } from 'zod';
import {
  httpEnv,
  kafkaEnv,
  loadEnv,
  mongoEnv,
  redisEnv,
} from '@packages/libs/config';
import type {
  OrderCancelled,
  OrderPaid,
  OrderPlaced,
  UserActivity,
} from '@packages/libs/events';
import { topics } from '@packages/libs/events';
import {
  createProducer,
  keepConsumerRunning,
  processOnce,
  startOutboxRelay,
  type EventHandler,
} from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import type { Tx } from '@packages/libs/prisma/transaction';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import { recordActivity } from './activity';
import {
  onOrderCancelled,
  onOrderPaid,
  onOrderPlaced,
  SOURCE,
  type Cause,
} from './sales';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...kafkaEnv,
  ...redisEnv,
  PORT: z.coerce.number().int().default(6004),
});

// The consumer group, and the name its processed events are recorded
// under. Every replica joins it; Kafka splits the partitions between them.
const CONSUMER = 'analytics';

// Applies an event's effect and records it as processed in one
// transaction, so a redelivered event is skipped.
const once =
  <T>(
    apply: (tx: Tx, data: T, occurredAt: string, cause: Cause) => Promise<void>
  ): EventHandler =>
  async (event, { logger }) => {
    const cause = {
      eventId: event.id,
      type: event.type,
      orderId: (event.data as { orderId?: string }).orderId ?? '',
    };
    const applied = await processOnce(CONSUMER, event.id, (tx) =>
      apply(tx, event.data as T, event.occurredAt, cause)
    );
    if (!applied) logger.debug('event already processed');
  };

const handlers: Record<string, EventHandler> = {
  UserActivity: once<UserActivity>((tx, data) => recordActivity(tx, data)),
  OrderPlaced: once<OrderPlaced>(onOrderPlaced),
  OrderPaid: once<OrderPaid>((tx, data, _at, cause) =>
    onOrderPaid(tx, data, cause)
  ),
  OrderCancelled: once<OrderCancelled>(onOrderCancelled),
};

// No public API: the HTTP server is for health, readiness and metrics.
const { app, logger, registry } = createServiceApp({
  service: 'analytics-service',
  corsOrigins: [],
  parseBody: false,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
    kafka: async () => {
      if (!consumer.ready())
        throw new Error('consumer has not joined its group');
    },
  },
});
finishServiceApp(app);

const producer = createProducer();

// Publishes the ShopStatsUpdated events the handlers write to the outbox.
const relay = startOutboxRelay({
  source: SOURCE,
  producer,
  redis,
  logger,
  registry,
});

const consumer = keepConsumerRunning({
  groupId: CONSUMER,
  topics: [topics.orders, topics.userActivity],
  handlers,
  producer,
  logger,
  registry,
  // Stats are derived only from events, so a new deployment can rebuild
  // them from what the topics still hold.
  fromBeginning: true,
});

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    await consumer.stop();
    await relay.stop();
    await producer.disconnect();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
