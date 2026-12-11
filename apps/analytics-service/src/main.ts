import { z } from 'zod';
import { httpEnv, loadEnv, mongoEnv } from '@packages/libs/config';
import prisma from '@packages/libs/prisma';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import { getKafka } from '@packages/utils/kafka';
import {
  analyticsActions,
  processAnalyticsEvent,
  type AnalyticsEvent,
} from './services/analytics.service';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  PORT: z.coerce.number().int().default(6004),
});

const consumer = getKafka().consumer({ groupId: 'user-events-group' });

// Ready once the consumer has joined its group; not ready after a crash.
let consumerReady = false;
consumer.on(consumer.events.GROUP_JOIN, () => {
  consumerReady = true;
});
consumer.on(consumer.events.CRASH, () => {
  consumerReady = false;
});

// A consumer has no API, but it still needs health, readiness and metrics
// endpoints for Kubernetes probes and Prometheus.
const { app, logger } = createServiceApp({
  service: 'analytics-service',
  corsOrigins: [],
  parseBody: false,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
    kafka: async () => {
      if (!consumerReady) throw new Error('consumer has not joined its group');
    },
  },
});
finishServiceApp(app);

const eventQueue: AnalyticsEvent[] = [];
const validActions = new Set<string>(analyticsActions);
let isProcessingQueue = false;

const isAnalyticsEvent = (value: unknown): value is AnalyticsEvent => {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Record<string, unknown>;

  return (
    typeof event.action === 'string' &&
    validActions.has(event.action) &&
    (event.userId === undefined || typeof event.userId === 'string') &&
    (event.productId === undefined || typeof event.productId === 'string') &&
    (event.shopId === undefined || typeof event.shopId === 'string') &&
    (event.country === undefined || typeof event.country === 'string') &&
    (event.city === undefined || typeof event.city === 'string') &&
    (event.device === undefined || typeof event.device === 'string')
  );
};

const processQueue = async () => {
  if (eventQueue.length === 0 || isProcessingQueue) return;

  isProcessingQueue = true;
  const events = [...eventQueue];
  eventQueue.length = 0;

  try {
    for (const event of events) {
      try {
        await processAnalyticsEvent(event);
      } catch (error) {
        logger.error({ err: error, event }, 'failed to process analytics event');
      }
    }
  } finally {
    isProcessingQueue = false;
  }
};

setInterval(() => {
  void processQueue();
}, 3000);

// kafka consumer for user events
export const consumeKafkaMessages = async () => {
  // connect to the kafka broker
  await consumer.connect();
  await consumer.subscribe({ topic: 'users-events', fromBeginning: false });

  await consumer.run({
    eachMessage: async ({ message }) => {
      if (!message.value) return;
      try {
        const event: unknown = JSON.parse(message.value.toString());
        if (!isAnalyticsEvent(event)) {
          logger.warn({ event }, 'ignoring invalid analytics event');
          return;
        }
        eventQueue.push(event);
      } catch (error) {
        logger.warn({ err: error }, 'failed to parse analytics event');
      }
    },
  });
};

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    await consumer.disconnect();
    await processQueue();
    await prisma.$disconnect();
  },
});

consumeKafkaMessages().catch((error) => {
  logger.fatal({ err: error }, 'kafka consumer failed to start');
  process.exit(1);
});
