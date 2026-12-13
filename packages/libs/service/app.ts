import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { Registry } from 'prom-client';
import { pinoHttp } from 'pino-http';
import {
  errorMiddleware,
  notFoundHandler,
} from '@packages/error-handler/error-middleware';
import { createLogger } from './logger';
import { createMetrics } from './metrics';

// A readiness check resolves if the dependency is usable and throws if not.
export type ReadinessCheck = () => Promise<unknown>;

export type ServiceAppOptions = {
  service: string;
  corsOrigins: string[];
  // Dependencies that must be reachable before the service takes traffic.
  readinessChecks?: Record<string, ReadinessCheck>;
  // Set to false for a proxy that forwards bodies without reading them.
  parseBody?: boolean;
  jsonLimit?: string;
};

export type ServiceApp = { app: Express; logger: Logger; registry: Registry };

const READINESS_TIMEOUT_MS = 2000;

// Accept a caller's request id only if it looks like one, so a client
// cannot inject arbitrary text into every log line of the request.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

const withTimeout = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
    ),
  ]);

// Builds an Express app with the cross-cutting middleware every service
// shares. Register routes on the returned app, then call finishServiceApp().
export const createServiceApp = ({
  service,
  corsOrigins,
  readinessChecks = {},
  parseBody = true,
  jsonLimit = '1mb',
}: ServiceAppOptions): ServiceApp => {
  const logger = createLogger(service);
  const metrics = createMetrics(service);
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Request id: reuse the one the gateway forwarded, otherwise create one.
  // It is returned in X-Request-Id, included in every log line and in error
  // bodies, so one id traces a request across services.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();
        req.headers['x-request-id'] = id;
        res.setHeader('X-Request-Id', id);
        return id;
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      // Probes and scrapes run every few seconds; logging them is noise.
      autoLogging: {
        ignore: (req) =>
          ['/healthz', '/readyz', '/metrics'].includes(req.url ?? ''),
      },
    })
  );
  app.use(metrics.middleware);

  app.use(
    cors({
      origin: corsOrigins,
      allowedHeaders: [
        'Authorization',
        'Content-Type',
        'Idempotency-Key',
        'X-Request-Id',
      ],
      exposedHeaders: ['X-Request-Id'],
      credentials: true,
    })
  );
  if (parseBody) {
    app.use(express.json({ limit: jsonLimit }));
    app.use(express.urlencoded({ limit: jsonLimit, extended: true }));
  }
  app.use(cookieParser());

  // Liveness: the process is up and the event loop responds. Deliberately
  // checks no dependencies, so a database outage does not make Kubernetes
  // restart every pod.
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Readiness: dependencies are reachable, so the pod may receive traffic.
  app.get('/readyz', async (_req, res) => {
    const results = await Promise.all(
      Object.entries(readinessChecks).map(async ([name, check]) => {
        try {
          await withTimeout(check(), READINESS_TIMEOUT_MS);
          return [name, 'ok'] as const;
        } catch (error) {
          logger.warn({ err: error, check: name }, 'readiness check failed');
          return [name, 'failed'] as const;
        }
      })
    );
    const ready = results.every(([, status]) => status === 'ok');
    res
      .status(ready ? 200 : 503)
      .json({ status: ready ? 'ok' : 'unavailable', checks: Object.fromEntries(results) });
  });

  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  return { app, logger, registry: metrics.registry };
};

// Adds the 404 and error handlers. Call after all routes are registered.
export const finishServiceApp = (app: Express) => {
  app.use(notFoundHandler);
  app.use(errorMiddleware);
};

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Starts listening and shuts down gracefully on SIGTERM/SIGINT: stop
// accepting connections, let in-flight requests finish, then close
// dependencies. Kubernetes sends SIGTERM before killing a pod.
export const startServer = (
  app: Express,
  {
    port,
    host,
    logger,
    beforeClose = () => undefined,
    onShutdown = async () => undefined,
  }: {
    port: number;
    host: string;
    logger: Logger;
    // Runs first, before the server stops accepting connections: close
    // long-lived connections (WebSockets) here, or the server waits for
    // them until the shutdown timeout.
    beforeClose?: () => void;
    onShutdown?: () => Promise<unknown>;
  }
): Server => {
  const server = app.listen(port, host, () => {
    logger.info({ port, host }, 'listening');
  });
  server.on('error', (error) => {
    logger.fatal({ err: error }, 'server error');
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');

    const forceExit = setTimeout(() => {
      logger.error('shutdown timed out, exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    beforeClose();
    server.close(async () => {
      try {
        await onShutdown();
        logger.info('shutdown complete');
        process.exit(0);
      } catch (error) {
        logger.error({ err: error }, 'error during shutdown');
        process.exit(1);
      }
    });
    // Idle keep-alive connections would otherwise hold server.close() open.
    server.closeIdleConnections();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return server;
};
