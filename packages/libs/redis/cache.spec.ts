import { cacheRequests, createCache } from './cache';

// An in-memory stand-in for the three Redis commands the cache uses.
const fakeRedis = () => {
  const data = new Map<string, string>();
  const ttls = new Map<string, number>();
  return {
    data,
    ttls,
    get: jest.fn(async (key: string) => data.get(key) ?? null),
    set: jest.fn(async (key: string, value: string, _ex: 'EX', ttl: number) => {
      data.set(key, value);
      ttls.set(key, ttl);
      return 'OK' as const;
    }),
    del: jest.fn(async (...keys: string[]) => {
      keys.forEach((key) => data.delete(key));
      return keys.length;
    }),
  };
};

const counts = async (cache: string) => {
  const { values } = await cacheRequests.get();
  const of = (result: string) =>
    values.find((v) => v.labels.cache === cache && v.labels.result === result)
      ?.value ?? 0;
  return { hit: of('hit'), miss: of('miss'), error: of('error') };
};

describe('createCache', () => {
  it('loads once on a miss, then serves hits from Redis', async () => {
    const redis = fakeRedis();
    const cache = createCache<{ id: number }>({ redis: redis as never, name: 't1', ttlSeconds: 100 });
    const loader = jest.fn(async () => ({ id: 1 }));

    expect(await cache.getOrLoad('a', loader)).toEqual({ id: 1 });
    expect(await cache.getOrLoad('a', loader)).toEqual({ id: 1 });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(await counts('t1')).toEqual({ hit: 1, miss: 1, error: 0 });
    const ttl = redis.ttls.get('cache:t1:a') ?? 0;
    expect(ttl).toBeGreaterThanOrEqual(100);
    expect(ttl).toBeLessThanOrEqual(110);
  });

  it('caches "not found" with the short negative TTL', async () => {
    const redis = fakeRedis();
    const cache = createCache({ redis: redis as never, name: 't2', ttlSeconds: 100, negativeTtlSeconds: 5, jitter: 0 });
    const loader = jest.fn(async () => null);

    expect(await cache.getOrLoad('gone', loader)).toBeNull();
    expect(await cache.getOrLoad('gone', loader)).toBeNull();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(redis.ttls.get('cache:t2:gone')).toBe(5);
  });

  it('coalesces concurrent misses into one load', async () => {
    const redis = fakeRedis();
    const cache = createCache({ redis: redis as never, name: 't3', ttlSeconds: 100 });
    let release!: (value: string) => void;
    const loader = jest.fn(() => new Promise<string>((resolve) => (release = resolve)));

    const results = Promise.all([1, 2, 3].map(() => cache.getOrLoad('k', loader)));
    await new Promise((resolve) => setImmediate(resolve));
    release('v');

    expect(await results).toEqual(['v', 'v', 'v']);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('invalidates keys so the next read reloads', async () => {
    const redis = fakeRedis();
    const cache = createCache({ redis: redis as never, name: 't4', ttlSeconds: 100 });
    await cache.getOrLoad('k', async () => 'old');
    await cache.invalidate('k');
    expect(await cache.getOrLoad('k', async () => 'new')).toBe('new');
  });

  it('falls back to the loader when Redis fails', async () => {
    const redis = fakeRedis();
    redis.get.mockRejectedValue(new Error('ECONNREFUSED'));
    const onError = jest.fn();
    const cache = createCache({ redis: redis as never, name: 't5', ttlSeconds: 100, onError });

    expect(await cache.getOrLoad('k', async () => 'db')).toBe('db');
    expect(onError).toHaveBeenCalled();
    expect(await counts('t5')).toEqual({ hit: 0, miss: 0, error: 1 });
  });

  it('reads through to the loader when disabled', async () => {
    const redis = fakeRedis();
    const cache = createCache({ redis: redis as never, name: 't6', ttlSeconds: 100, enabled: false });
    const loader = jest.fn(async () => 'db');

    await cache.getOrLoad('k', loader);
    await cache.getOrLoad('k', loader);

    expect(loader).toHaveBeenCalledTimes(2);
    expect(redis.get).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });
});
