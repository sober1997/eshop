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
import { scheduleCleanup } from './jobs/cleanup.job';
import { storages } from './services/storage';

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
