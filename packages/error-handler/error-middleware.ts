import { NextFunction, Request, Response } from 'express';
import { AppError, ConflictError } from './index';

export type ErrorBody = {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
};

export const errorBody = (
  code: string,
  message: string,
  requestId?: string,
  details?: unknown
): ErrorBody => ({
  error: {
    code,
    message,
    ...(details !== undefined && { details }),
    ...(requestId && { requestId }),
  },
});

// Set by the request-id middleware (pino-http) before any route runs.
const requestIdOf = (req: Request): string | undefined =>
  (req as Request & { id?: string }).id;

// Errors raised by express.json() / body-parser carry a `type` and status.
type BodyParserError = Error & { type?: string; status?: number };

const fromBodyParser = (err: BodyParserError): AppError | undefined => {
  if (err.type === 'entity.parse.failed') {
    return new AppError('Request body is not valid JSON', 400, 'INVALID_JSON');
  }
  if (err.type === 'entity.too.large') {
    return new AppError('Request body is too large', 413, 'PAYLOAD_TOO_LARGE');
  }
  return undefined;
};

// Prisma reports a unique-index violation as P2002. Two requests can pass
// an "already exists?" check at the same moment; the unique index is what
// actually rejects the second one, so answer it with 409 like the check.
type DatabaseError = Error & { code?: unknown; meta?: { target?: unknown } };

const fromDatabase = (err: DatabaseError): AppError | undefined => {
  if (err.code === 'P2002') {
    return new ConflictError('A record with the same unique value exists', {
      constraint: err.meta?.target,
    });
  }
  return undefined;
};

export const notFoundHandler = (req: Request, res: Response) => {
  res
    .status(404)
    .json(
      errorBody(
        'ROUTE_NOT_FOUND',
        `No route for ${req.method} ${req.path}`,
        requestIdOf(req)
      )
    );
};

// Must be registered after all routes. Known operational errors keep their
// status and message; anything else becomes a generic 500 so internal
// details (stack traces, database messages) never reach the client. The
// original error is attached to the response so the request logger records
// it with the request id.
export const errorMiddleware = (
  err: Error,
  req: Request,
  res: Response,
  // Express identifies error handlers by their four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction
) => {
  const requestId = requestIdOf(req);
  const appError =
    err instanceof AppError
      ? err
      : (fromBodyParser(err as BodyParserError) ??
        fromDatabase(err as DatabaseError));

  (res as Response & { err?: Error }).err = err;

  if (appError) {
    return res
      .status(appError.statusCode)
      .json(
        errorBody(appError.code, appError.message, requestId, appError.details)
      );
  }

  return res
    .status(500)
    .json(
      errorBody(
        'INTERNAL_ERROR',
        'Something went wrong, please try again',
        requestId
      )
    );
};
