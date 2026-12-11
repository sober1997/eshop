import type { Redis } from 'ioredis';

// Fixed-window counter: the first hit in a window creates the key with an
// expiry, later hits increment it. Done in one Lua script so the INCR and
// the expiry cannot be split by a crash (which would leave a counter that
// never expires and blocks the caller forever).
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
};

const toResult = (count: number, ttlMs: number, limit: number) => ({
  allowed: count <= limit,
  count,
  remaining: Math.max(0, limit - count),
  retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
});

export const createRateLimiter = (redis: Redis) => ({
  // Counts one attempt against the limit and reports whether it is allowed.
  async hit(key: string, limit: number, windowMs: number) {
    const [count, ttlMs] = (await redis.eval(
      HIT_SCRIPT,
      1,
      key,
      String(windowMs)
    )) as [number, number];
    return toResult(count, ttlMs, limit);
  },

  // Reports the current state without counting an attempt.
  async peek(key: string, limit: number): Promise<RateLimitResult> {
    const [count, ttlMs] = await Promise.all([redis.get(key), redis.pttl(key)]);
    return toResult(Number(count ?? 0), ttlMs, limit);
  },

  async reset(key: string) {
    await redis.del(key);
  },
});

export type RateLimiter = ReturnType<typeof createRateLimiter>;
