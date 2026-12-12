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
import { createProducer, keepConsumerRunning } from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import { cacheRequests } from '@packages/libs/redis/cache';
import { api, router } from './routes';
import { buildOpenApi, serveDocs } from '@packages/libs/service/api';
import { scheduleCleanup } from './jobs/cleanup.job';
import { storages } from './services/storage';
import {
  CONSUMER,
  createInventoryHandlers,
} from './inventory/inventory.handlers';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  ...kafkaEnv,
  PORT: z.coerce.number().int().default(6003),
  // Vendors are alerted when a sale leaves this many units or fewer.
  LOW_STOCK_THRESHOLD: z.coerce.number().int().min(0).default(5),
});

const { app, logger, registry } = createServiceApp({
  service: 'product-service',
  corsOrigins: config.CORS_ORIGINS,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
    // Not Kafka: the catalog must stay up when Kafka is down. The
    // inventory consumer's health shows in kafka_messages_total and logs.
    redis: () => redis.ping(),
  },
});

registry.registerMetric(cacheRequests);

app.get('/', (_req, res) => {
  res.send({ message: 'Hello Product API' });
});

serveDocs(
  app,
  buildOpenApi(api, {
    title: 'eshop catalog API',
    version: '1.0.0',
    description: 'Products, categories, shops, images and discount codes.',
    basePath: '/api/v1',
    tags: [
      {
        name: 'Catalog',
        description: 'Public product listing, search and details',
      },
      { name: 'Products', description: 'Creating and changing products' },
      { name: 'Images', description: 'Product image uploads' },
      { name: 'Shops' },
      { name: 'Seller', description: "The signed-in seller's own data" },
      { name: 'Admin' },
    ],
  })
);

app.use('/api/v1', router);

finishServiceApp(app);

logger.info({ storage: storages.primary.name }, 'image storage configured');
const cleanup = scheduleCleanup(logger);

// Follow-up work on order events: evict cached pages whose stock changed,
// alert vendors about low stock, count sales.
const producer = createProducer();
const inventory = keepConsumerRunning({
  groupId: CONSUMER,
  topics: [topics.orders],
  handlers: createInventoryHandlers({
    producer,
    redis,
    lowStockThreshold: config.LOW_STOCK_THRESHOLD,
  }),
  producer,
  logger,
  registry,
});

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    cleanup.stop();
    await inventory.stop();
    await producer.disconnect();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
