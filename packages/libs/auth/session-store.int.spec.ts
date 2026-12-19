import {
  RedisContainer,
  type StartedRedisContainer,
} from '@testcontainers/redis';
import Redis from 'ioredis';
import { createRateLimiter } from '../redis/rate-limit';
import { authKeys, createSessionStore } from './session-store';
import type { AccessClaims } from './tokens';

// Runs against a real Redis because the behaviour under test is Redis
// semantics: Lua atomicity, TTLs and MGET.
let container: StartedRedisContainer;
let redis: Redis;

beforeAll(async () => {
  container = await new RedisContainer('redis:7.4-alpine').start();
  redis = new Redis(container.getConnectionUrl());
});

afterAll(async () => {
  redis?.disconnect();
  await container?.stop();
});

beforeEach(() => redis.flushall());

const claims = (overrides: Partial<AccessClaims> = {}): AccessClaims => ({
  sub: 'account-1',
  role: 'customer',
  sid: 'session-1',
  iatMs: Date.now(),
  ...overrides,
});

describe('refresh token rotation', () => {
  it('accepts a token once, then within the grace period, then never', async () => {
    const store = createSessionStore(redis);
    await store.saveRefreshToken('jti-1', 'session-1');

    expect(await store.useRefreshToken('jti-1')).toBe('ok');
    expect(await store.useRefreshToken('jti-1')).toBe('grace');

    // Simulate the grace period running out.
    await redis.del(authKeys.refreshToken('jti-1'));
    expect(await store.useRefreshToken('jti-1')).toBe('reused');
  });

  it('does not extend the grace period on repeated use', async () => {
    const store = createSessionStore(redis);
    await store.saveRefreshToken('jti-1', 'session-1');
    await store.useRefreshToken('jti-1');
    await redis.pexpire(authKeys.refreshToken('jti-1'), 1000);

    await store.useRefreshToken('jti-1');

    expect(
      await redis.pttl(authKeys.refreshToken('jti-1'))
    ).toBeLessThanOrEqual(1000);
  });

  it('lets exactly one of many concurrent uses win', async () => {
    const store = createSessionStore(redis);
    await store.saveRefreshToken('jti-1', 'session-1');

    const results = await Promise.all(
      Array.from({ length: 20 }, () => store.useRefreshToken('jti-1'))
    );

    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 'grace')).toHaveLength(19);
  });

  it('treats a never-issued token as reuse', async () => {
    expect(await createSessionStore(redis).useRefreshToken('forged')).toBe(
      'reused'
    );
  });
});

describe('revocation', () => {
  it('revokes one session without affecting others', async () => {
    const store = createSessionStore(redis);
    await store.revokeSession('session-1');

    expect(await store.isRevoked(claims({ sid: 'session-1' }))).toBe(true);
    expect(await store.isRevoked(claims({ sid: 'session-2' }))).toBe(false);
  });

  it('revokes every token issued before "log out everywhere"', async () => {
    const store = createSessionStore(redis);
    const before = claims({ iatMs: Date.now() - 1000 });
    await store.revokeAllSessions('account-1');
    const after = claims({ iatMs: Date.now() + 1 });

    expect(await store.isRevoked(before)).toBe(true);
    expect(await store.isRevoked(after)).toBe(false);
  });

  it('returns the cached account with the revocation state in one call', async () => {
    const store = createSessionStore(redis);
    await store.cacheAccount('customer', 'account-1', {
      id: 'account-1',
      role: 'customer',
    });

    const state = await store.loadAuthState(claims());

    expect(state).toEqual({
      revoked: false,
      cachedAccount: { id: 'account-1', role: 'customer' },
    });
    await store.invalidateAccount('customer', 'account-1');
    expect((await store.loadAuthState(claims())).cachedAccount).toBeNull();
  });
});

describe('rate limiter', () => {
  it('allows up to the limit within a window, then blocks', async () => {
    const limiter = createRateLimiter(redis);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await limiter.hit('k', 3, 60_000));

    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3].retryAfterSeconds).toBeGreaterThan(0);
  });

  it('counts concurrent hits exactly and always sets an expiry', async () => {
    const limiter = createRateLimiter(redis);
    await Promise.all(
      Array.from({ length: 50 }, () => limiter.hit('k', 100, 60_000))
    );

    expect(await redis.get('k')).toBe('50');
    expect(await redis.pttl('k')).toBeGreaterThan(0);
  });

  it('starts a new window after expiry', async () => {
    const limiter = createRateLimiter(redis);
    await limiter.hit('k', 1, 100);
    expect((await limiter.hit('k', 1, 100)).allowed).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect((await limiter.hit('k', 1, 100)).allowed).toBe(true);
  });
});
