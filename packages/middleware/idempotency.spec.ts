import express from 'express';
import request from 'supertest';
import { errorMiddleware } from '@packages/error-handler/error-middleware';
import { idempotent } from './idempotency';

// In-memory stand-in for SET (with NX), GET and DEL.
const fakeRedis = () => {
  const data = new Map<string, string>();
  return {
    data,
    set: jest.fn(async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && data.has(key)) return null;
      data.set(key, value);
      return 'OK';
    }),
    get: jest.fn(async (key: string) => data.get(key) ?? null),
    del: jest.fn(async (key: string) => Number(data.delete(key))),
  };
};

const build = (redis = fakeRedis(), status = 201) => {
  let runs = 0;
  let release: (() => void) | undefined;
  const app = express();
  app.use(express.json());
  app.post(
    '/orders',
    idempotent({ redis: redis as never, scope: 'checkout', principal: () => 'user-1' }),
    async (req, res) => {
      runs++;
      if (req.body.slow) await new Promise<void>((resolve) => (release = resolve));
      res.status(status).json({ data: { order: runs } });
    }
  );
  app.use(errorMiddleware);
  return { app, redis, runs: () => runs, release: () => release?.() };
};

const KEY = '3f2b8c1e-checkout-key';

describe('idempotent', () => {
  it('requires a well-formed key', async () => {
    const { app } = build();
    expect((await request(app).post('/orders').send({})).status).toBe(400);
    expect((await request(app).post('/orders').set('Idempotency-Key', 'short').send({})).status).toBe(400);
  });

  it('runs once and replays the stored response for a retry', async () => {
    const { app, runs } = build();
    const first = await request(app).post('/orders').set('Idempotency-Key', KEY).send({ a: 1 });
    const retry = await request(app).post('/orders').set('Idempotency-Key', KEY).send({ a: 1 });

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(runs()).toBe(1);
  });

  it('rejects the same key with a different body', async () => {
    const { app } = build();
    await request(app).post('/orders').set('Idempotency-Key', KEY).send({ a: 1 });
    const res = await request(app).post('/orders').set('Idempotency-Key', KEY).send({ a: 2 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 409 while the first request is still running', async () => {
    const { app, release } = build();
    const first = request(app).post('/orders').set('Idempotency-Key', KEY).send({ slow: true }).then((r) => r);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const concurrent = await request(app).post('/orders').set('Idempotency-Key', KEY).send({ slow: true });
    release();

    expect(concurrent.status).toBe(409);
    expect(concurrent.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect((await first).status).toBe(201);
  });

  it('releases the key after an error so the client can retry', async () => {
    const { app, redis, runs } = build(fakeRedis(), 409);
    await request(app).post('/orders').set('Idempotency-Key', KEY).send({});
    await new Promise((resolve) => setImmediate(resolve));
    expect(redis.data.size).toBe(0);
    await request(app).post('/orders').set('Idempotency-Key', KEY).send({});
    expect(runs()).toBe(2);
  });

  it('lets requests through when Redis is down', async () => {
    const redis = fakeRedis();
    redis.set.mockRejectedValue(new Error('ECONNREFUSED'));
    const { app, runs } = build(redis);
    expect((await request(app).post('/orders').set('Idempotency-Key', KEY).send({})).status).toBe(201);
    expect(runs()).toBe(1);
  });
});
