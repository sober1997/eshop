import { z } from 'zod';
import {
  httpEnv,
  jwtEnv,
  kafkaEnv,
  loadEnv,
  mongoEnv,
  redisEnv,
} from '@packages/libs/config';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { topics, type PaymentSucceeded } from '@packages/libs/events';
import {
  createProducer,
  keepConsumerRunning,
  startOutboxRelay,
} from '@packages/libs/kafka';
import { startServer } from '@packages/libs/service/app';
import { createOrderApp } from './app';
import { scheduleOrderExpiry } from './jobs/expire-orders.job';
import { SOURCE } from './orders/events';
import { applyPayment, PAYMENTS_CONSUMER } from './orders/lifecycle.service';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  ...kafkaEnv,
  PORT: z.coerce.number().int().default(6005),
  // How long a customer has to pay before the order is cancelled.
  ORDER_PAYMENT_TIMEOUT_MINUTES: z.coerce.number().positive().default(30),
});

const { app, logger, registry } = createOrderApp({
  corsOrigins: config.CORS_ORIGINS,
  paymentTimeoutMs: config.ORDER_PAYMENT_TIMEOUT_MINUTES * 60_000,
});

const expiry = scheduleOrderExpiry(logger);

// Publishes the order events committed to the outbox. Kafka being down
// does not stop checkout: events wait in the outbox until it is back.
const producer = createProducer();
const relay = startOutboxRelay({
  source: SOURCE,
  producer,
  redis,
  logger,
  registry,
});

// Orders become PAID when payment-service reports a confirmed payment.
// Like the relay, this does not gate readiness: with Kafka down, checkout
// and order history keep working and payments are applied once it is back.
const payments = keepConsumerRunning({
  groupId: PAYMENTS_CONSUMER,
  topics: [topics.payments],
  handlers: {
    PaymentSucceeded: async (event) => {
      await applyPayment(event.id, event.data as PaymentSucceeded);
    },
  },
  producer,
  logger,
  registry,
});

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    expiry.stop();
    await payments.stop();
    await relay.stop();
    await producer.disconnect();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
