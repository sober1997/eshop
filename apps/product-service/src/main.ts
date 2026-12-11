import { z } from 'zod';
import swaggerUi from 'swagger-ui-express';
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
import router from './routes';
import './jobs/product-crone.job'; // starts the expired-product cleanup job

const swaggerDocument = require('./swagger-output.json');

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
  // Product images are currently uploaded as base64 in a JSON body.
  jsonLimit: '10mb',
});

registry.registerMetric(cacheRequests);

app.get('/', (_req, res) => {
  res.send({ message: 'Hello Product API' });
});

app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
app.get('/docs-json', (_req, res) => {
  res.json(swaggerDocument);
});

app.use('/api/v1', router);

finishServiceApp(app);

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: () => Promise.all([prisma.$disconnect(), redis.quit()]),
});
