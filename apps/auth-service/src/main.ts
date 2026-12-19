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
import { api, router } from './routes/auth.router';
import { buildOpenApi, serveDocs } from '@packages/libs/service/api';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  PORT: z.coerce.number().int().default(6001),
});

const { app, logger } = createServiceApp({
  service: 'auth-service',
  corsOrigins: config.CORS_ORIGINS,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
    redis: () => redis.ping(),
  },
});

app.get('/', (_req, res) => {
  res.send({ message: 'Hello API' });
});

serveDocs(
  app,
  buildOpenApi(api, {
    title: 'eshop auth API',
    version: '1.0.0',
    description: 'Accounts, sessions and passwords for customers, admins and sellers.',
    basePath: '/api/v1',
    tags: [
    { name: 'Auth', description: 'Registration, sign-in and sessions' },
    { name: 'Password', description: 'Forgotten and first passwords' },
    { name: 'Account', description: 'The signed-in account' },
  ],
  })
);

app.use('/api/v1', router);

finishServiceApp(app);

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: () => Promise.all([prisma.$disconnect(), redis.quit()]),
});
