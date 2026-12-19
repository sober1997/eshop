import type { NextFunction, Request, Response } from 'express';
import {
  collectDefaultMetrics,
  Histogram,
  Registry,
} from 'prom-client';

// One registry per process. Default metrics cover the Node runtime (event
// loop lag, heap, GC, open handles); the histogram covers HTTP traffic.
export const createMetrics = (service: string) => {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });

  const httpDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const stop = httpDuration.startTimer();
    res.on('finish', () => {
      stop({
        method: req.method,
        route: routeLabel(req),
        status_code: String(res.statusCode),
      });
    });
    next();
  };

  return { registry, middleware };
};

// Label by route pattern (/api/get-product/:slug), never by raw URL: one
// label value per product slug would create unbounded time series.
const routeLabel = (req: Request): string => {
  if (req.route?.path) return `${req.baseUrl}${req.route.path}`;
  return 'unmatched';
};
