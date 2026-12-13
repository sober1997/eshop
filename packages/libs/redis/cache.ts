import type { Redis } from 'ioredis';
import { Counter } from 'prom-client';

// Cache-aside (lazy loading) over Redis:
//   read:  try Redis; on a miss, load from MongoDB and store with a TTL.
//   write: update MongoDB, then delete the key (never write the new value:
//          two concurrent writers could leave the older value cached).
//
// - TTL with jitter: entries written together do not all expire in the
//   same second and send a burst of misses to the database.
// - Negative caching: "not found" is cached briefly too, so requests for
//   a missing key (a deleted product, a scraper guessing slugs) do not hit
//   the database every time.
// - Request coalescing: concurrent misses for one key in this process
//   share a single database load instead of each running it.
// - Redis failures fall back to the database: the cache is an
//   optimization, so losing it must not fail requests.
//
// The window that remains: a reader that loaded the old value before a
// write can store it after the writer's delete. It stays stale for at
// most one TTL, which is why TTLs are short.

export const cacheRequests = new Counter({
  name: 'cache_requests_total',
  help: 'Cache lookups by cache name and result (hit, miss, error)',
  labelNames: ['cache', 'result'] as const,
  // Registered by the service on its own registry.
  registers: [],
});

const MISSING = '{"__missing":true}';

export type CacheOptions = {
  redis: Pick<Redis, 'get' | 'set' | 'del'>;
  name: string;
  ttlSeconds: number;
  negativeTtlSeconds?: number;
  // Fraction of the TTL added at random, e.g. 0.1 for up to +10%.
  jitter?: number;
  onError?: (err: unknown) => void;
  // false: every read goes to the loader (the database). For measuring
  // what the cache saves, and for ruling it out while debugging.
  enabled?: boolean;
};

export const createCache = <T>({
  redis,
  name,
  ttlSeconds,
  negativeTtlSeconds = 30,
  jitter = 0.1,
  onError = () => undefined,
  enabled = true,
}: CacheOptions) => {
  const inFlight = new Map<string, Promise<T | null>>();
  const fullKey = (key: string) => `cache:${name}:${key}`;
  const ttlWithJitter = (ttl: number) =>
    Math.max(1, Math.round(ttl * (1 + Math.random() * jitter)));

  const count = (result: 'hit' | 'miss' | 'error') =>
    cacheRequests.inc({ cache: name, result });

  const store = async (key: string, value: T | null) => {
    try {
      await redis.set(
        fullKey(key),
        value === null ? MISSING : JSON.stringify(value),
        'EX',
        ttlWithJitter(value === null ? negativeTtlSeconds : ttlSeconds)
      );
    } catch (err) {
      onError(err);
    }
  };

  const load = (key: string, loader: () => Promise<T | null>) => {
    const pending = inFlight.get(key);
    if (pending) return pending;

    const promise = (async () => {
      const value = await loader();
      await store(key, value);
      return value;
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  return {
    async getOrLoad(key: string, loader: () => Promise<T | null>) {
      if (!enabled) return loader();
      let cached: string | null;
      try {
        cached = await redis.get(fullKey(key));
      } catch (err) {
        count('error');
        onError(err);
        return loader();
      }

      if (cached !== null) {
        count('hit');
        return cached === MISSING ? null : (JSON.parse(cached) as T);
      }
      count('miss');
      return load(key, loader);
    },

    // Call after the database write has succeeded.
    async invalidate(...keys: string[]) {
      if (keys.length === 0) return;
      try {
        await redis.del(...keys.map(fullKey));
      } catch (err) {
        onError(err);
      }
    },
  };
};

export type Cache<T> = ReturnType<typeof createCache<T>>;
