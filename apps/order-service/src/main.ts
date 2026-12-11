import { z } from 'zod';
import {
  httpEnv,
  jwtEnv,
  loadEnv,
  mongoEnv,
  redisEnv,
} from '@packages/libs/config';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { startServer } from '@packages/libs/service/app';
import { createOrderApp } from './app';
import { scheduleOrderExpiry } from './jobs/expire-orders.job';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  PORT: z.coerce.number().int().default(6005),
  // How long a customer has to pay before the order is cancelled.
  ORDER_PAYMENT_TIMEOUT_MINUTES: z.coerce.number().positive().default(30),
});

const { app, logger } = createOrderApp({
  corsOrigins: config.CORS_ORIGINS,
  paymentTimeoutMs: config.ORDER_PAYMENT_TIMEOUT_MINUTES * 60_000,
});

const expiry = scheduleOrderExpiry(logger);

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: () => {
    expiry.stop();
    return Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
