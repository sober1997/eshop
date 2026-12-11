import type { NextFunction, Response } from 'express';
import { AuthError, UnauthorizedError } from '@packages/error-handler';
import type { Role } from '@packages/libs/auth/tokens';

export type { Role };

// Allows the request only if isAuthenticated set one of the given roles.
// Customers and admins are accounts in the users collection; sellers
// (vendors) are accounts in the sellers collection.
export const requireRole =
  (...allowed: Role[]) =>
  (req: any, _res: Response, next: NextFunction) => {
    if (!req.role) return next(new UnauthorizedError());
    if (!allowed.includes(req.role)) {
      return next(new AuthError(`Requires role: ${allowed.join(' or ')}`));
    }
    return next();
  };

export const isSeller = requireRole('seller');
export const isCustomer = requireRole('customer');
export const isAdmin = requireRole('admin');
