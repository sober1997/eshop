// Operational errors that handlers throw or pass to next(). The error
// middleware turns each into the standard response body:
//   { "error": { "code", "message", "details"?, "requestId" } }
// `code` is stable and machine-readable; `message` is for humans.

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode: number,
    code = 'ERROR',
    details?: unknown,
    isOperational = true
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, new.target);
  }
}

// 400: the request is malformed or fails validation.
export class ValidationError extends AppError {
  constructor(message = 'Invalid request data', details?: unknown) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

// 401: the caller is not authenticated (missing, expired or invalid token).
export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

// 403: the caller is authenticated but not allowed to do this.
export class AuthError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'FORBIDDEN');
  }
}

// 404: the resource does not exist (or is hidden from this caller).
export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

// 409: the request conflicts with the current state (e.g. duplicate).
export class ConflictError extends AppError {
  constructor(message = 'Conflict', details?: unknown) {
    super(message, 409, 'CONFLICT', details);
  }
}

// 429: the caller exceeded a rate limit.
export class RateLimitError extends AppError {
  constructor(message = 'Too many requests, please try again later') {
    super(message, 429, 'RATE_LIMITED');
  }
}

// 502: a dependency (another service, a third-party API) failed.
export class UpstreamError extends AppError {
  constructor(message = 'Upstream service error', details?: unknown) {
    super(message, 502, 'UPSTREAM_ERROR', details);
  }
}

export class DatabaseError extends AppError {
  constructor(message = 'Database error', details?: unknown) {
    super(message, 500, 'DATABASE_ERROR', details);
  }
}
