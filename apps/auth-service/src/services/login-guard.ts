import { RateLimitError } from '@packages/error-handler';
import redis from '@packages/libs/redis';
import { createRateLimiter } from '@packages/libs/redis/rate-limit';

const limiter = createRateLimiter(redis);

const WINDOW_MS = 15 * 60 * 1000;
// Per client IP, across all accounts: slows credential stuffing, where one
// client tries leaked passwords against many accounts.
export const MAX_ATTEMPTS_PER_IP = 30;
// Per account, consecutive failures: stops password guessing against one
// account even when the attacker rotates IP addresses.
export const MAX_FAILURES_PER_ACCOUNT = 5;

const ipKey = (ip: string) => `auth:login-ip:${ip}`;
// Lowercased so 'Alice@x.com' and 'alice@x.com' share one counter.
const failureKey = (email: string) => `auth:login-fail:${email.toLowerCase()}`;

const tooMany = (retryAfterSeconds: number) =>
  new RateLimitError(
    `Too many login attempts. Try again in ${Math.ceil(
      retryAfterSeconds / 60
    )} minute(s)`
  );

// Call before checking the password. Throws 429 when either limit is hit.
export const assertLoginAllowed = async (ip: string, email: string) => {
  const perIp = await limiter.hit(ipKey(ip), MAX_ATTEMPTS_PER_IP, WINDOW_MS);
  if (!perIp.allowed) throw tooMany(perIp.retryAfterSeconds);

  const failures = await limiter.peek(
    failureKey(email),
    MAX_FAILURES_PER_ACCOUNT
  );
  if (failures.count >= MAX_FAILURES_PER_ACCOUNT) {
    throw tooMany(failures.retryAfterSeconds);
  }
};

export const recordLoginFailure = (email: string) =>
  limiter.hit(failureKey(email), MAX_FAILURES_PER_ACCOUNT, WINDOW_MS);

export const recordLoginSuccess = (email: string) =>
  limiter.reset(failureKey(email));
