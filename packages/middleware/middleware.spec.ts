import { z } from 'zod';
import {
  ValidationError,
  AuthError,
  UnauthorizedError,
} from '@packages/error-handler';
import { paginated, paginationQuery } from '@packages/utils/pagination';
import { validate } from './validate';
import { requireRole } from './authorizeRoles';

const run = (middleware: any, req: any) => {
  const next = jest.fn();
  middleware(req, {}, next);
  return { next, req };
};

describe('validate', () => {
  const middleware = validate({
    params: z.object({ id: z.string().length(24) }),
    query: paginationQuery,
    body: z.object({ email: z.email(), qty: z.coerce.number().int().min(1) }),
  });

  it('replaces input with parsed values and drops unknown fields', () => {
    const { next, req } = run(middleware, {
      params: { id: 'a'.repeat(24) },
      query: { page: '2' },
      body: { email: 'a@b.co', qty: '3', role: 'admin' },
    });

    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual({ page: 2, limit: 20 });
    expect(req.body).toEqual({ email: 'a@b.co', qty: 3 });
  });

  it('reports every invalid field at once', () => {
    const { next } = run(middleware, {
      params: { id: 'short' },
      query: { limit: '500' },
      body: { email: 'nope', qty: 0 },
    });

    const error = next.mock.calls[0][0];
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.details.map((d: any) => `${d.location}.${d.path}`)).toEqual([
      'params.id',
      'query.limit',
      'body.email',
      'body.qty',
    ]);
  });
});

describe('requireRole', () => {
  it('passes an allowed role', () => {
    const { next } = run(requireRole('seller', 'admin'), { role: 'admin' });
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects another role with 403', () => {
    const { next } = run(requireRole('seller'), { role: 'customer' });
    expect(next.mock.calls[0][0]).toBeInstanceOf(AuthError);
  });

  it('rejects an unauthenticated request with 401', () => {
    const { next } = run(requireRole('seller'), {});
    expect(next.mock.calls[0][0]).toBeInstanceOf(UnauthorizedError);
  });
});

describe('paginated', () => {
  it('computes total pages', () => {
    expect(
      paginated([1, 2], { page: 1, limit: 2, total: 5 }).pagination
    ).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });
  });
});
