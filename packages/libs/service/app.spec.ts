import request from 'supertest';
import {
  AppError,
  NotFoundError,
  ValidationError,
} from '@packages/error-handler';
import { createServiceApp, finishServiceApp, type ReadinessCheck } from './app';

// Silence request logs in test output.
process.env.LOG_LEVEL = 'silent';

const buildApp = (readinessChecks: Record<string, ReadinessCheck> = {}) => {
  const { app } = createServiceApp({
    service: 'test-service',
    corsOrigins: ['http://localhost:3000'],
    readinessChecks,
  });
  app.get('/missing', (_req, _res, next) =>
    next(new NotFoundError('Product not found'))
  );
  app.post('/validate', (_req, _res, next) =>
    next(new ValidationError('Bad input', { field: 'email' }))
  );
  app.get('/boom', () => {
    throw new Error('connection string with password=hunter2');
  });
  app.post('/echo', (req, res) => res.json(req.body));
  app.post('/duplicate', () => {
    // The shape Prisma gives a unique-index violation.
    throw Object.assign(new Error('Unique constraint failed'), {
      code: 'P2002',
      meta: { target: 'products_slug_key' },
    });
  });
  finishServiceApp(app);
  return app;
};

describe('service app', () => {
  describe('health endpoints', () => {
    it('reports liveness without checking dependencies', async () => {
      const failing = jest.fn().mockRejectedValue(new Error('down'));
      const res = await request(buildApp({ db: failing })).get('/healthz');

      expect(res.status).toBe(200);
      expect(failing).not.toHaveBeenCalled();
    });

    it('is ready when every check passes', async () => {
      const res = await request(
        buildApp({ db: async () => 'pong', cache: async () => 'PONG' })
      ).get('/readyz');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: 'ok',
        checks: { db: 'ok', cache: 'ok' },
      });
    });

    it('is not ready when a check fails, and says which one', async () => {
      const res = await request(
        buildApp({
          db: async () => 'pong',
          cache: async () => {
            throw new Error('ECONNREFUSED');
          },
        })
      ).get('/readyz');

      expect(res.status).toBe(503);
      expect(res.body.checks).toEqual({ db: 'ok', cache: 'failed' });
    });

    it('treats a hanging check as failed instead of hanging the probe', async () => {
      const res = await request(
        buildApp({ db: () => new Promise(() => undefined) })
      ).get('/readyz');

      expect(res.status).toBe(503);
    }, 5000);

    it('serves Prometheus metrics', async () => {
      const app = buildApp();
      await request(app).get('/missing');
      const res = await request(app).get('/metrics');

      expect(res.status).toBe(200);
      expect(res.text).toContain('http_request_duration_seconds_count');
      expect(res.text).toContain('route="/missing"');
    });
  });

  describe('request ids', () => {
    it('generates an id and returns it in the header and error body', async () => {
      const res = await request(buildApp()).get('/missing');

      const id = res.headers['x-request-id'];
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect(res.body.error.requestId).toBe(id);
    });

    it('reuses a well-formed id from the caller', async () => {
      const res = await request(buildApp())
        .get('/missing')
        .set('X-Request-Id', 'gateway-trace-123');

      expect(res.headers['x-request-id']).toBe('gateway-trace-123');
    });

    it('replaces a malformed id instead of trusting it', async () => {
      const res = await request(buildApp())
        .get('/missing')
        .set('X-Request-Id', '<script>alert(1)</script>');

      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe('error format', () => {
    it('maps operational errors to their status and code', async () => {
      const res = await request(buildApp()).post('/validate');

      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'Bad input',
        details: { field: 'email' },
      });
    });

    it('hides the message of unexpected errors', async () => {
      const res = await request(buildApp()).get('/boom');

      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL_ERROR');
      expect(JSON.stringify(res.body)).not.toContain('hunter2');
    });

    it('returns 400 for malformed JSON', async () => {
      const res = await request(buildApp())
        .post('/echo')
        .set('Content-Type', 'application/json')
        .send('{"broken":');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_JSON');
    });

    it('returns 413 for an oversized body', async () => {
      const res = await request(buildApp())
        .post('/echo')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ data: 'x'.repeat(2 * 1024 * 1024) }));

      expect(res.status).toBe(413);
      expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    });

    it('returns 409 for a unique-index violation', async () => {
      const res = await request(buildApp()).post('/duplicate');

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'CONFLICT',
        details: { constraint: 'products_slug_key' },
      });
    });

    it('returns a JSON 404 for unknown routes', async () => {
      const res = await request(buildApp()).get('/no-such-route');

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    });

    it('keeps custom codes on AppError subclasses', () => {
      const error = new AppError('Out of stock', 409, 'INSUFFICIENT_STOCK');
      expect(error).toMatchObject({
        statusCode: 409,
        code: 'INSUFFICIENT_STOCK',
        name: 'AppError',
      });
    });
  });
});
