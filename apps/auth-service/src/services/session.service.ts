import type { CookieOptions, Request, Response } from 'express';
import { UnauthorizedError } from '@packages/error-handler';
import redis from '@packages/libs/redis';
import { createSessionStore } from '@packages/libs/auth/session-store';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  newSessionId,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  type Role,
} from '@packages/libs/auth/tokens';

export const sessions = createSessionStore(redis);

// The refresh cookie is sent only to the auth endpoints that need it
// (refresh, logout), not with every API call, which narrows its exposure.
const REFRESH_COOKIE_PATH = '/api/v1/auth';

// Customers/admins and sellers use different cookie names. Starting one
// kind of session ends the other in this browser, so a request never
// carries two identities.
const cookieNames = (role: Role) =>
  role === 'seller'
    ? { access: 'seller_access_token', refresh: 'seller_refresh_token' }
    : { access: 'access_token', refresh: 'refresh_token' };

const ALL_COOKIES = [cookieNames('customer'), cookieNames('seller')];

const baseCookie = (): CookieOptions => {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    // Production UIs and API are on different sites, which needs 'none'
    // (and therefore Secure); 'lax' is enough for localhost.
    sameSite: isProduction ? 'none' : 'lax',
  };
};

const clearSessionCookies = (res: Response) => {
  for (const names of ALL_COOKIES) {
    res.clearCookie(names.access, { ...baseCookie(), path: '/' });
    res.clearCookie(names.refresh, {
      ...baseCookie(),
      path: REFRESH_COOKIE_PATH,
    });
  }
};

const writeTokens = async (
  res: Response,
  claims: { sub: string; role: Role; sid: string }
) => {
  const accessToken = signAccessToken(claims);
  const refresh = signRefreshToken(claims);
  await sessions.saveRefreshToken(refresh.jti, claims.sid);

  const names = cookieNames(claims.role);
  res.cookie(names.access, accessToken, {
    ...baseCookie(),
    path: '/',
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(names.refresh, refresh.token, {
    ...baseCookie(),
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
  });
};

// Starts a new session (login, signup, Google sign-in).
export const startSession = async (
  res: Response,
  account: { id: string; role: Role }
) => {
  clearSessionCookies(res);
  await writeTokens(res, {
    sub: account.id,
    role: account.role,
    sid: newSessionId(),
  });
};

const readRefreshToken = (req: Request) =>
  req.cookies?.refresh_token || req.cookies?.seller_refresh_token;

// Exchanges a refresh token for a new access + refresh token pair. Each
// refresh token works once: presenting a used one again means it was
// copied, so the whole session is revoked (refresh-token reuse detection).
export const rotateSession = async (req: Request, res: Response) => {
  const token = readRefreshToken(req);
  if (!token) throw new UnauthorizedError('No refresh token');

  const claims = verifyRefreshToken(token);
  if (!claims) throw new UnauthorizedError('Refresh token expired or invalid');
  if (await sessions.isRevoked(claims)) {
    clearSessionCookies(res);
    throw new UnauthorizedError('Session revoked');
  }

  const use = await sessions.useRefreshToken(claims.jti);
  if (use === 'reused') {
    await sessions.revokeSession(claims.sid);
    clearSessionCookies(res);
    throw new UnauthorizedError('Session revoked');
  }

  await writeTokens(res, {
    sub: claims.sub,
    role: claims.role,
    sid: claims.sid,
  });
  return claims;
};

// Logs out this browser: revokes the session server-side (its access token
// stops working immediately) and clears the cookies.
export const endSession = async (req: Request, res: Response) => {
  const token = readRefreshToken(req);
  const claims = token ? verifyRefreshToken(token) : null;
  if (claims) await sessions.revokeSession(claims.sid);
  clearSessionCookies(res);
};
