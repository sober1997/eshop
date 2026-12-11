import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { errorBody } from '@packages/error-handler/error-middleware';
import type { RateLimiter } from '@packages/libs/redis/rate-limit';

type Options = {
  limiter: RateLimiter;
  limit: number;
  windowMs: number;
  logger: Logger;
};

// Per-client request limit at the edge. The counter lives in Redis, so
// every gateway replica shares it: with an in-memory counter, N replicas
// would let each client make N times the limit.
//
// If Redis is unreachable the request is let through (fail open): the
// limit protects the services from abuse, and refusing every request
// because the counter store is down would be a self-inflicted outage.
// The services keep their own stricter limits, such as login attempts.
export const rateLimit =
  ({ limiter, limit, windowMs, logger }: Options) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const windowId = Math.floor(Date.now() / windowMs);
    const key = `ratelimit:gateway:${req.ip}:${windowId}`;

    let result;
    try {
      result = await limiter.hit(key, limit, windowMs);
    } catch (err) {
      logger.warn({ err }, 'rate limiter unavailable, allowing request');
      return next();
    }

    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    res.setHeader('RateLimit-Reset', String(result.retryAfterSeconds));

    if (result.allowed) return next();

    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    return res
      .status(429)
      .json(
        errorBody(
          'RATE_LIMITED',
          'Too many requests, please try again later',
          (req as Request & { id?: string }).id
        )
      );
  };
