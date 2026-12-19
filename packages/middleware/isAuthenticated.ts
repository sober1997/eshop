import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '@packages/error-handler';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import { createSessionStore } from '@packages/libs/auth/session-store';
import {
  verifyAccessToken,
  type AccessClaims,
  type Role,
} from '@packages/libs/auth/tokens';

const sessions = createSessionStore(redis);

export const ACCESS_COOKIES = ['access_token', 'seller_access_token'] as const;

const readAccessToken = (req: Request): string | undefined => {
  for (const name of ACCESS_COOKIES) {
    const value = req.cookies?.[name];
    if (value) return value;
  }
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
};

// Loads the account without its password hash: it must never reach req,
// where any handler that echoes the account would leak it.
const loadAccount = async (claims: AccessClaims) =>
  claims.role === 'seller'
    ? prisma.sellers.findUnique({
        where: { id: claims.sub },
        include: { shop: true },
        omit: { password: true },
      })
    : prisma.users.findUnique({
        where: { id: claims.sub },
        omit: { password: true },
      });

// The role an account has now, which wins over the role in the token.
const currentRole = (claims: AccessClaims, account: any): Role =>
  claims.role === 'seller' ? 'seller' : account.role;

// Checks an access token the way every request is checked: signature and
// expiry, session not revoked, account still exists with the same role.
// Returns the claims and the account (without its password hash); throws
// UnauthorizedError otherwise. Cost: a JWT signature check plus one Redis
// MGET; MongoDB is read only on an account-cache miss. Also used for
// WebSocket handshakes (realtime-service).
export const authenticateToken = async (token: string | undefined) => {
  if (!token) throw new UnauthorizedError('Access token missing');

  const claims = verifyAccessToken(token);
  if (!claims) throw new UnauthorizedError('Access token expired or invalid');

  const state = await sessions.loadAuthState(claims);
  if (state.revoked) throw new UnauthorizedError('Session revoked');

  let account = state.cachedAccount;
  if (!account) {
    account = await loadAccount(claims);
    if (!account) throw new UnauthorizedError('Account not found');
    await sessions.cacheAccount(claims.role, claims.sub, account);
  }

  // A role change (e.g. admin revoked) ends existing sessions at once
  // rather than when the token expires.
  if (currentRole(claims, account) !== claims.role) {
    throw new UnauthorizedError('Session out of date, please log in again');
  }
  return { claims, account };
};

// Authenticates the request and sets req.role, req.auth and req.user (for
// customers/admins) or req.seller.
const isAuthenticated = async (
  req: any,
  _res: Response,
  next: NextFunction
) => {
  try {
    const { claims, account } = await authenticateToken(readAccessToken(req));
    req.auth = claims;
    req.role = claims.role;
    if (claims.role === 'seller') req.seller = account;
    else req.user = account;
    return next();
  } catch (error) {
    // UnauthorizedError answers 401. Infrastructure failures are not
    // authentication failures: they answer 500 instead of a 401, which
    // would log the user out.
    return next(error);
  }
};

export default isAuthenticated;
