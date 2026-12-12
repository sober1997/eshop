import { z } from 'zod';
import {
  httpEnv,
  kafkaEnv,
  loadEnv,
  mongoEnv,
  smtpEnv,
} from '@packages/libs/config';
import { topics } from '@packages/libs/events';
import {
  createProducer,
  keepConsumerRunning,
  processOnceAfter,
} from '@packages/libs/kafka';
import { createMailer } from '@packages/libs/mail';
import prisma from '@packages/libs/prisma';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import {
  CONSUMER,
  createNotificationHandlers,
  type Directory,
} from './handlers';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...kafkaEnv,
  ...smtpEnv,
  PORT: z.coerce.number().int().default(6006),
  // Where links in emails point.
  STOREFRONT_URL: z.string().url().default('http://localhost:3000'),
  SELLER_URL: z.string().url().default('http://localhost:3001'),
});

// Read-only lookups of who to write to.
const directory: Directory = {
  customer: async (userId) => {
    const user = await prisma.users.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    });
    return user ?? undefined;
  },
  shop: async (shopId) => {
    const shop = await prisma.shops.findUnique({
      where: { id: shopId },
      select: { name: true, sellers: { select: { email: true, name: true } } },
    });
    return shop
      ? {
          shopName: shop.name,
          email: shop.sellers.email,
          name: shop.sellers.name,
        }
      : undefined;
  },
};

const { app, logger, registry } = createServiceApp({
  service: 'notification-service',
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
const consumer = keepConsumerRunning({
  groupId: CONSUMER,
  topics: [topics.orders, topics.inventory],
  handlers: createNotificationHandlers({
    mailer: createMailer(config),
    directory,
    links: {
      storefrontUrl: config.STOREFRONT_URL,
      sellerUrl: config.SELLER_URL,
    },
    once: (key, send) => processOnceAfter(CONSUMER, key, send),
  }),
  producer,
  logger,
  registry,
  // New messages only (the default): a fresh deployment must not email a
  // week of old orders.
});

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    await consumer.stop();
    await producer.disconnect();
    await prisma.$disconnect();
  },
});
