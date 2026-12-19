import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { ValidationError } from '@packages/error-handler';

type RequestSchemas = {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
};

export type FieldError = { location: string; path: string; message: string };

// Validates and normalizes request input before the handler runs. Parsed
// values replace the raw ones, so handlers get coerced, defaulted and
// stripped data (unknown body fields are dropped by z.object()). Every
// problem is reported at once, in error.details.
export const validate =
  (schemas: RequestSchemas) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const errors: FieldError[] = [];

    for (const location of ['params', 'query', 'body'] as const) {
      const schema = schemas[location];
      if (!schema) continue;

      const result = schema.safeParse(req[location] ?? {});
      if (result.success) {
        // Express 4 exposes req.query as a plain, writable property.
        (req as unknown as Record<string, unknown>)[location] = result.data;
      } else {
        for (const issue of result.error.issues) {
          errors.push({
            location,
            path: issue.path.join('.'),
            message: issue.message,
          });
        }
      }
    }

    if (errors.length > 0) {
      return next(new ValidationError('Invalid request', errors));
    }
    return next();
  };
