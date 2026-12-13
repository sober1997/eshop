import type { NextFunction, Response } from 'express';
import proxy from 'express-http-proxy';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { z } from 'zod';
import { httpEnv, loadEnv, redisEnv } from '@packages/libs/config';
import { errorBody } from '@packages/error-handler/error-middleware';
import redis from '@packages/libs/redis';
import { createRateLimiter } from '@packages/libs/redis/rate-limit';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import { serveGatewayDocs } from './docs';
import { rateLimit } from './rate-limit';
import { resolveUpstream, type Upstream } from './routes';

const config = loadEnv({
  ...httpEnv,
  ...redisEnv,
  PORT: z.coerce.number().int().default(8080),
  AUTH_SERVICE_URL: z.string().url().default('http://localhost:6001'),
  PRODUCT_SERVICE_URL: z.string().url().default('http://localhost:6003'),
  ORDER_SERVICE_URL: z.string().url().default('http://localhost:6005'),
  PAYMENT_SERVICE_URL: z.string().url().default('http://localhost:6007'),
  REALTIME_SERVICE_URL: z.string().url().default('http://localhost:6008'),
  // Requests per client IP per window, across all gateway replicas.
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

const { app, logger } = createServiceApp({
  service: 'api-gateway',
  corsOrigins: config.CORS_ORIGINS,
  readinessChecks: {
    redis: () => redis.ping(),
  },
  // The gateway forwards request bodies untouched; each service parses
  // them and enforces its own size limit.
  parseBody: false,
});

serveGatewayDocs(
  app,
  {
    auth: config.AUTH_SERVICE_URL,
    product: config.PRODUCT_SERVICE_URL,
    order: config.ORDER_SERVICE_URL,
    payment: config.PAYMENT_SERVICE_URL,
  },
  logger
);

app.use(
  rateLimit({
    limiter: createRateLimiter(redis),
    limit: config.RATE_LIMIT_MAX,
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    logger,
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
  const unreachable = err?.code === 'ECONNREFUSED' || err?.code === 'ENOTFOUND';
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
    // Forward the path unchanged: services mount their routes at /api/v1.
    proxyReqPathResolver: (req) => req.originalUrl,
    proxyErrorHandler,
  });

const upstreams: Record<Upstream, ReturnType<typeof forwardTo>> = {
  auth: forwardTo(config.AUTH_SERVICE_URL),
  product: forwardTo(config.PRODUCT_SERVICE_URL),
  order: forwardTo(config.ORDER_SERVICE_URL),
  payment: forwardTo(config.PAYMENT_SERVICE_URL),
};

// Socket.IO (WebSocket, with long polling as the fallback) to
// realtime-service, which authenticates the handshake itself. The upgrade
// is proxied below; polling requests pass the rate limiter above.
const realtimeProxy = createProxyMiddleware({
  target: config.REALTIME_SERVICE_URL,
  pathFilter: '/socket.io',
  ws: true,
  on: {
    error: (err, _req, res) => {
      logger.error({ err }, 'realtime upstream failed');
      // For a WebSocket upgrade, res is the raw socket: close it.
      if (!('setHeader' in res)) return void res.destroy();
      if (!res.headersSent)
        res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          errorBody(
            'UPSTREAM_UNAVAILABLE',
            'The service is temporarily unavailable, please try again'
          )
        )
      );
    },
  },
});
app.use(realtimeProxy);

// Paths no service owns fall through to the standard 404.
app.use((req, res, next) => {
  const upstream = resolveUpstream(req.path);
  if (!upstream) return next();
  return upstreams[upstream](req, res, next);
});

finishServiceApp(app);

const server = startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: () => redis.quit(),
});
server.on('upgrade', realtimeProxy.upgrade);
