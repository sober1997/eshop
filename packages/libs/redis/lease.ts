import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';

// A lease: a lock with an expiry that its holder keeps renewing. Used to
// elect one replica to run a loop (the outbox relay). If the holder dies,
// it stops renewing and another replica takes over within `ttlMs`.
//
// Renew and release check the token, so a holder whose lease expired
// (a long GC pause, a network split) cannot extend or delete the lease
// another replica now holds.

const RENEW = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0`;

const RELEASE = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0`;

export type Lease = {
  // Takes the lease if it is free, or renews it if held. True if held.
  hold: () => Promise<boolean>;
  release: () => Promise<void>;
};

export const createLease = (
  redis: Redis,
  key: string,
  ttlMs: number
): Lease => {
  const token = randomUUID();
  let held = false;

  return {
    async hold() {
      if (held) {
        held = (await redis.eval(RENEW, 1, key, token, String(ttlMs))) === 1;
        if (held) return true;
      }
      held = (await redis.set(key, token, 'PX', ttlMs, 'NX')) === 'OK';
      return held;
    },
    async release() {
      if (!held) return;
      held = false;
      await redis.eval(RELEASE, 1, key, token);
    },
  };
};
