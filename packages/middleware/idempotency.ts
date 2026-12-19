import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { AppError, ValidationError } from '@packages/error-handler';

// Makes a POST safe to retry. The client sends an Idempotency-Key header
// (a UUID it generates once per logical operation, e.g. per checkout
// click) and repeats it on every retry. The first request runs; a retry
// with the same key gets the stored response instead of running again, so
// a timeout followed by a retry cannot place two orders or charge twice.
//
// Per key, Redis holds { state: 'processing' } while the request runs and
// { state: 'done', status, body } afterwards (24 hours). A request that
// arrives while the first is still running gets 409 and should retry.
// Reusing a key with a different body is a client bug: 422.
//
// Only successful (2xx) responses are stored. After a 4xx (say, out of
// stock) or a 5xx the key is released, so the client can fix the problem
// and retry with the same key.
//
// Redis is a fast first line, not the guarantee: handlers must also make
// the write itself idempotent (checkout has a unique index on the key).
// If Redis is unavailable, requests pass through to that guarantee.

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
// Long enough for the slowest request; if the process dies mid-request
// the key frees itself after this.
const PROCESSING_TTL_SECONDS = 60;
const RESULT_TTL_SECONDS = 24 * 60 * 60;

type Stored =
  | { state: 'processing'; fingerprint: string }
  | { state: 'done'; fingerprint: string; status: number; body: unknown };

export type IdempotentRequest = Request & { idempotencyKey?: string };

const fingerprintOf = (req: Request) =>
  createHash('sha256')
    .update(
      `${req.method} ${req.baseUrl}${req.path}\n${JSON.stringify(
        req.body ?? null
      )}`
    )
    .digest('hex');

export const idempotent =
  ({
    redis,
    scope,
    principal,
    logger,
  }: {
    redis: Pick<Redis, 'set' | 'get' | 'del'>;
    scope: string;
    // Keys are per account: two users can pick the same key.
    principal: (req: Request) => string;
    logger?: Logger;
  }) =>
  async (req: IdempotentRequest, res: Response, next: NextFunction) => {
    const key = req.get(IDEMPOTENCY_HEADER);
    if (!key || !KEY_PATTERN.test(key)) {
      return next(
        new ValidationError(
          `${IDEMPOTENCY_HEADER} header required: 8-128 letters, digits, _ or - (a UUID works)`
        )
      );
    }
    req.idempotencyKey = key;
    const redisKey = `idem:${scope}:${principal(req)}:${key}`;
    const fingerprint = fingerprintOf(req);

    let acquired: string | null;
    try {
      acquired = await redis.set(
        redisKey,
        JSON.stringify({ state: 'processing', fingerprint } satisfies Stored),
        'EX',
        PROCESSING_TTL_SECONDS,
        'NX'
      );
    } catch (err) {
      logger?.warn(
        { err },
        'idempotency store unavailable; relying on the database'
      );
      return next();
    }

    if (!acquired) {
      const raw = await redis.get(redisKey).catch(() => null);
      const stored = raw ? (JSON.parse(raw) as Stored) : null;
      if (!stored) return next(); // expired between SET and GET: treat as new
      if (stored.fingerprint !== fingerprint) {
        return next(
          new AppError(
            `This ${IDEMPOTENCY_HEADER} was used for a different request`,
            422,
            'IDEMPOTENCY_KEY_REUSED'
          )
        );
      }
      if (stored.state === 'processing') {
        res.setHeader('Retry-After', '1');
        return next(
          new AppError(
            'A request with this key is still being processed',
            409,
            'IDEMPOTENCY_IN_PROGRESS'
          )
        );
      }
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(stored.status).json(stored.body);
    }

    // Capture the response the handler sends, then store or release.
    const json = res.json.bind(res);
    let body: unknown;
    res.json = (payload: unknown) => {
      body = payload;
      return json(payload);
    };
    res.on('finish', () => {
      const done =
        res.statusCode >= 200 && res.statusCode < 300
          ? redis.set(
              redisKey,
              JSON.stringify({
                state: 'done',
                fingerprint,
                status: res.statusCode,
                body,
              } satisfies Stored),
              'EX',
              RESULT_TTL_SECONDS
            )
          : redis.del(redisKey);
      Promise.resolve(done).catch((err) =>
        logger?.warn({ err }, 'could not record idempotent response')
      );
    });
    return next();
  };
