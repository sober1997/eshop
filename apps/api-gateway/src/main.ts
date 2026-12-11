import type { NextFunction, Request, Response } from 'express';
import proxy from 'express-http-proxy';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { httpEnv, loadEnv, mongoEnv } from '@packages/libs/config';
import { errorBody } from '@packages/error-handler/error-middleware';
import prisma from '@packages/libs/prisma';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import initializeSiteConfig from './libs/initializeSiteConfig';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  PORT: z.coerce.number().int().default(8080),
  AUTH_SERVICE_URL: z.string().url().default('http://localhost:6001'),
  PRODUCT_SERVICE_URL: z.string().url().default('http://localhost:6003'),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1000),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

const { app, logger } = createServiceApp({
  service: 'api-gateway',
  corsOrigins: config.CORS_ORIGINS,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
  },
  // The gateway forwards request bodies untouched; each service parses
  // them and enforces its own size limit.
  parseBody: false,
});

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
    handler: (req, res) => {
      res
        .status(429)
        .json(
          errorBody(
            'RATE_LIMITED',
            'Too many requests, please try again later',
            (req as Request & { id?: string }).id
          )
        );
    },
  })
);

// Turn upstream failures into the standard error body: 504 when the
// service did not answer in time, 502 when it could not be reached.
const proxyErrorHandler = (
  err: NodeJS.ErrnoException,
  res: Response,
  next: NextFunction
) => {
  const timedOut = err?.code === 'ECONNRESET' || err?.code === 'ETIMEDOUT';
  const unreachable =
    err?.code === 'ECONNREFUSED' || err?.code === 'ENOTFOUND';
  if (!timedOut && !unreachable) return next(err);

  logger.error({ err }, 'upstream request failed');
  const requestId = res.getHeader('X-Request-Id') as string | undefined;
  res
    .status(timedOut ? 504 : 502)
    .json(
      errorBody(
        timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        'The service is temporarily unavailable, please try again',
        requestId
      )
    );
};

const forwardTo = (target: string) =>
  proxy(target, {
    timeout: config.UPSTREAM_TIMEOUT_MS,
    proxyErrorHandler,
  });

app.use('/product', forwardTo(config.PRODUCT_SERVICE_URL));
app.use('/', forwardTo(config.AUTH_SERVICE_URL));

finishServiceApp(app);

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: () => prisma.$disconnect(),
});

initializeSiteConfig()
  .then(() => logger.info('site configuration initialized'))
  .catch((error) => logger.error({ err: error }, 'site configuration failed'));
