import type { Redis } from 'ioredis';
import {
  REFRESH_TOKEN_TTL_SECONDS,
  type AccessClaims,
  type Role,
} from './tokens';

// Redis keys behind sessions. Access tokens stay stateless JWTs, but each
// authenticated request also reads these keys (one MGET), which lets a
// logout or password change take effect immediately instead of after the
// access token expires.
export const authKeys = {
  // Tokens issued before this time (ms) are rejected: "log out everywhere".
  validAfter: (accountId: string) => `auth:valid-after:${accountId}`,
  // A single revoked session (logout, or refresh-token reuse detected).
  revokedSession: (sid: string) => `auth:revoked-session:${sid}`,
  // One entry per unused refresh token.
  refreshToken: (jti: string) => `auth:refresh:${jti}`,
  // Cached account (without password), so authenticating does not hit
  // MongoDB on every request.
  account: (role: Role, accountId: string) =>
    `auth:account:${role === 'seller' ? 'seller' : 'user'}:${accountId}`,
};

export const ACCOUNT_CACHE_TTL_SECONDS = 5 * 60;

// How long a just-rotated refresh token keeps working. Two tabs that
// refresh at the same moment both send the old token; without a grace
// period the second would look like token theft and log the user out.
export const REFRESH_REUSE_GRACE_SECONDS = 30;

// Atomically: unknown token -> nil; already rotated -> return the marker
// without touching its TTL (the grace period is not extended); otherwise
// replace the entry with the marker for the grace period and return the
// previous value. Atomic, so two concurrent requests cannot both get 'ok'.
const USE_REFRESH_TOKEN_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if not value then return false end
if value == ARGV[1] then return value end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return value
`;

const ROTATED_MARKER = JSON.stringify({ rotated: true });

export type AuthState = {
  revoked: boolean;
  cachedAccount: Record<string, unknown> | null;
};

export const createSessionStore = (redis: Redis) => ({
  // One round trip for everything isAuthenticated needs from Redis.
  async loadAuthState(claims: AccessClaims): Promise<AuthState> {
    const [validAfter, revokedSession, account] = await redis.mget(
      authKeys.validAfter(claims.sub),
      authKeys.revokedSession(claims.sid),
      authKeys.account(claims.role, claims.sub)
    );
    const revoked =
      revokedSession !== null ||
      (validAfter !== null && claims.iatMs < Number(validAfter));
    return {
      revoked,
      cachedAccount: account ? JSON.parse(account) : null,
    };
  },

  async isRevoked(claims: AccessClaims) {
    return (await this.loadAuthState(claims)).revoked;
  },

  async cacheAccount(role: Role, accountId: string, account: object) {
    await redis.set(
      authKeys.account(role, accountId),
      JSON.stringify(account),
      'EX',
      ACCOUNT_CACHE_TTL_SECONDS
    );
  },

  // Call after any change to an account (shop created, role changed...).
  async invalidateAccount(role: Role, accountId: string) {
    await redis.del(authKeys.account(role, accountId));
  },

  async saveRefreshToken(jti: string, sid: string) {
    await redis.set(
      authKeys.refreshToken(jti),
      JSON.stringify({ sid }),
      'EX',
      REFRESH_TOKEN_TTL_SECONDS
    );
  },

  // Marks a refresh token as used. Returns 'ok' the first time, 'grace'
  // when it was rotated moments ago (concurrent refresh), and 'reused'
  // when it is unknown: already rotated long ago, revoked, or never issued.
  async useRefreshToken(jti: string): Promise<'ok' | 'grace' | 'reused'> {
    const previous = (await redis.eval(
      USE_REFRESH_TOKEN_SCRIPT,
      1,
      authKeys.refreshToken(jti),
      ROTATED_MARKER,
      String(REFRESH_REUSE_GRACE_SECONDS)
    )) as string | null;
    if (previous === null) return 'reused';
    if (previous === ROTATED_MARKER) return 'grace';
    return 'ok';
  },

  async revokeSession(sid: string) {
    await redis.set(
      authKeys.revokedSession(sid),
      '1',
      'EX',
      REFRESH_TOKEN_TTL_SECONDS
    );
  },

  // Invalidates every token issued so far for this account.
  async revokeAllSessions(accountId: string) {
    await redis.set(
      authKeys.validAfter(accountId),
      String(Date.now()),
      'EX',
      REFRESH_TOKEN_TTL_SECONDS
    );
  },
});

export type SessionStore = ReturnType<typeof createSessionStore>;
