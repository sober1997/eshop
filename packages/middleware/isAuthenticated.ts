import { NextFunction, Response } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '@packages/libs/prisma';
import { UnauthorizedError } from '@packages/error-handler';

type AccessTokenPayload = { id?: string; role?: 'user' | 'seller' };

const isAuthenticated = async (req: any, _res: Response, next: NextFunction) => {
  try {
    const token =
      req.cookies['access_token'] ||
      req.cookies['seller_access_token'] ||
      req.headers.authorization?.split(' ')[1];

    if (!token) return next(new UnauthorizedError('Access token missing'));

    let decoded: AccessTokenPayload;
    try {
      decoded = jwt.verify(
        token,
        process.env.ACCESS_TOKEN_SECRET!
      ) as AccessTokenPayload;
    } catch {
      return next(new UnauthorizedError('Access token expired or invalid'));
    }

    // Never load the password hash into req: it would leak through any
    // handler that echoes the account back (e.g. /logged-in-user).
    let account;
    if (decoded.role === 'user' && decoded.id) {
      account = await prisma.users.findUnique({
        where: { id: decoded.id },
        omit: { password: true },
      });
      req.user = account;
    } else if (decoded.role === 'seller' && decoded.id) {
      account = await prisma.sellers.findUnique({
        where: { id: decoded.id },
        include: { shop: true },
        omit: { password: true },
      });
      req.seller = account;
    }

    if (!account) return next(new UnauthorizedError('Account not found'));
    req.role = decoded.role;
    return next();
  } catch (error) {
    // Database failures are not authentication failures: let the error
    // middleware report them as a 500 instead of logging the user out.
    return next(error);
  }
};

export default isAuthenticated;
