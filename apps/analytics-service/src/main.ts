import { z } from 'zod';
import { httpEnv, kafkaEnv, loadEnv, mongoEnv } from '@packages/libs/config';
import type { OrderCancelled, OrderPaid, OrderPlaced, UserActivity } from '@packages/libs/events';
import { topics } from '@packages/libs/events';
import { createProducer, processOnce, startConsumer, type EventHandler } from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import type { Tx } from '@packages/libs/prisma/transaction';
import { createServiceApp, finishServiceApp, startServer } from '@packages/libs/service/app';
import { recordActivity } from './activity';
import { onOrderCancelled, onOrderPaid, onOrderPlaced } from './sales';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...kafkaEnv,
  PORT: z.coerce.number().int().default(6004),
});

// The consumer group, and the name its processed events are recorded
// under. Every replica joins it; Kafka splits the partitions between them.
const CONSUMER = 'analytics';

// Applies an event's effect and records it as processed in one
// transaction, so a redelivered event is skipped.
const once =
  <T>(apply: (tx: Tx, data: T, occurredAt: string) => Promise<void>): EventHandler =>
  async (event, { logger }) => {
    const applied = await processOnce(CONSUMER, event.id, (tx) => apply(tx, event.data as T, event.occurredAt));
    if (!applied) logger.debug('event already processed');
  };

const handlers: Record<string, EventHandler> = {
  UserActivity: once<UserActivity>((tx, data) => recordActivity(tx, data)),
  OrderPlaced: once<OrderPlaced>(onOrderPlaced),
  OrderPaid: once<OrderPaid>((tx, data) => onOrderPaid(tx, data)),
  OrderCancelled: once<OrderCancelled>(onOrderCancelled),
};

let consumerReady = () => false;

// No public API: the HTTP server is for health, readiness and metrics.
const { app, logger, registry } = createServiceApp({
  service: 'analytics-service',
  corsOrigins: [],
  parseBody: false,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
    kafka: async () => {
      if (!consumerReady()) throw new Error('consumer has not joined its group');
    },
  },
});
finishServiceApp(app);

const producer = createProducer();

const consumer = startConsumer({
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
consumer.then((running) => {
  consumerReady = running.ready;
});

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    await (await consumer.catch(() => undefined))?.stop();
    await producer.disconnect();
    await prisma.$disconnect();
  },
});

consumer.catch((error) => {
  logger.fatal({ err: error }, 'kafka consumer failed to start');
  process.exit(1);
});
