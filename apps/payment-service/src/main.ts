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
  startOutboxRelay,
} from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { startServer } from '@packages/libs/service/app';
import { createPaymentApp } from './app';
import { createStripeGateway } from './gateway';
import { CONSUMER, createPaymentHandlers } from './payouts';
import { SOURCE } from './payments.service';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  ...kafkaEnv,
  PORT: z.coerce.number().int().default(6007),
  // Stripe test-mode keys. Without them the service runs but payments
  // answer 503.
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  // The platform's cut of each vendor's sales, in basis points (1000 = 10%).
  PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(10_000).default(1000),
});

const gateway = config.STRIPE_SECRET_KEY
  ? createStripeGateway({
      secretKey: config.STRIPE_SECRET_KEY,
      webhookSecret: config.STRIPE_WEBHOOK_SECRET ?? '',
    })
  : undefined;

const { app, logger, registry } = createPaymentApp({
  corsOrigins: config.CORS_ORIGINS,
  gateway,
});
if (!gateway) logger.warn('STRIPE_SECRET_KEY not set: payments are disabled');
else if (!config.STRIPE_WEBHOOK_SECRET)
  logger.warn('STRIPE_WEBHOOK_SECRET not set: every webhook will be rejected');

// Publishes PaymentSucceeded/PaymentFailed written by the webhook handler.
const producer = createProducer();
const relay = startOutboxRelay({
  source: SOURCE,
  producer,
  redis,
  logger,
  registry,
});

// Vendor transfers, refunds and intent cancellation follow order events.
const consumer = gateway
  ? keepConsumerRunning({
      groupId: CONSUMER,
      topics: [topics.orders],
      handlers: createPaymentHandlers({
        gateway,
        feeBps: config.PLATFORM_FEE_BPS,
        accounts: {
          connectedAccount: async (shopId) => {
            const shop = await prisma.shops.findUnique({
              where: { id: shopId },
              select: { sellers: { select: { stripeId: true } } },
            });
            return shop?.sellers.stripeId ?? undefined;
          },
        },
      }),
      producer,
      logger,
      registry,
    })
  : undefined;

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    await consumer?.stop();
    await relay.stop();
    await producer.disconnect();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
