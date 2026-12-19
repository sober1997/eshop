import type { NextFunction, Request, Response } from 'express';

// Express 4 does not catch rejected promises from async handlers; this
// forwards them to the error middleware instead of leaving the request
// hanging (or crashing the process on an unhandled rejection).
export const asyncHandler =
  <Req extends Request = Request>(
    handler: (req: Req, res: Response, next: NextFunction) => Promise<unknown>
  ) =>
  (req: Request, res: Response, next: NextFunction) => {
    handler(req as Req, res, next).catch(next);
  };
