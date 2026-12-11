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

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  PORT: z.coerce.number().int().default(6003),
});

const { app, logger, registry } = createServiceApp({
  service: 'product-service',
  corsOrigins: config.CORS_ORIGINS,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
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
    { name: 'Catalog', description: 'Public product listing, search and details' },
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

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: () => {
    cleanup.stop();
    return Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
