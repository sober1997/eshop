import express from 'express';
import request from 'supertest';
import pino from 'pino';
import { rateLimit } from './rate-limit';
import type { RateLimiter } from '@packages/libs/redis/rate-limit';

const appWith = (limiter: Partial<RateLimiter>) => {
  const app = express();
  app.use(
    rateLimit({
      limiter: limiter as RateLimiter,
      limit: 2,
      windowMs: 60_000,
      logger: pino({ level: 'silent' }),
    })
  );
  app.get('/', (_req, res) => res.send('ok'));
  return app;
};

describe('gateway rate limit', () => {
  it('allows requests under the limit and reports the remaining budget', async () => {
    const app = appWith({
      hit: async () => ({ allowed: true, count: 1, remaining: 1, retryAfterSeconds: 60 }),
    });
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['ratelimit-remaining']).toBe('1');
  });

  it('answers 429 with Retry-After in the standard error format', async () => {
    const app = appWith({
      hit: async () => ({ allowed: false, count: 3, remaining: 0, retryAfterSeconds: 42 }),
    });
    const res = await request(app).get('/');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('42');
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('lets requests through when Redis is unavailable', async () => {
    const app = appWith({
      hit: async () => {
        throw new Error('connection refused');
      },
    });
    expect((await request(app).get('/')).status).toBe(200);
  });
});
