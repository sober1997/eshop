import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

export const roles = ['customer', 'seller', 'admin'] as const;
export type Role = (typeof roles)[number];

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

// sub: account id. sid: session id, shared by every token of one login so
// the whole session can be revoked. iatMs: issue time in milliseconds,
// compared against "revoke all sessions before" timestamps (JWT's own iat
// has one-second resolution, too coarse for "log in right after a reset").
const accessClaims = z.object({
  sub: z.string().min(1),
  role: z.enum(roles),
  sid: z.string().min(1),
  iatMs: z.number().int(),
});
const refreshClaims = accessClaims.extend({ jti: z.string().min(1) });

export type AccessClaims = z.infer<typeof accessClaims>;
export type RefreshClaims = z.infer<typeof refreshClaims>;

// HS256 only: pinning the algorithm stops a token from choosing how it is
// verified (e.g. alg "none").
const ALGORITHM = 'HS256' as const;

const secret = (name: 'ACCESS_TOKEN_SECRET' | 'REFRESH_TOKEN_SECRET') => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
};

export const newSessionId = () => randomUUID();

export const signAccessToken = (claims: Omit<AccessClaims, 'iatMs'>) =>
  jwt.sign({ ...claims, iatMs: Date.now() }, secret('ACCESS_TOKEN_SECRET'), {
    algorithm: ALGORITHM,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });

export const signRefreshToken = (claims: Omit<AccessClaims, 'iatMs'>) => {
  const jti = randomUUID();
  const token = jwt.sign(
    { ...claims, jti, iatMs: Date.now() },
    secret('REFRESH_TOKEN_SECRET'),
    { algorithm: ALGORITHM, expiresIn: REFRESH_TOKEN_TTL_SECONDS }
  );
  return { token, jti };
};

const verify = <T>(token: string, key: string, schema: z.ZodType<T>) => {
  try {
    const payload = jwt.verify(token, key, { algorithms: [ALGORITHM] });
    const parsed = schema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

// Return the claims, or null if the token is invalid, expired or malformed.
export const verifyAccessToken = (token: string): AccessClaims | null =>
  verify(token, secret('ACCESS_TOKEN_SECRET'), accessClaims);

export const verifyRefreshToken = (token: string): RefreshClaims | null =>
  verify(token, secret('REFRESH_TOKEN_SECRET'), refreshClaims);
