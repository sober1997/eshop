import pino, { type Logger } from 'pino';

// JSON logs on stdout, one object per line, so a log collector can index
// them by field (service, requestId, statusCode...). For readable local
// output, pipe through pino-pretty: `node dist/main.js | npx pino-pretty`.
export const createLogger = (service: string): Logger =>
  pino({
    level: process.env.LOG_LEVEL ?? 'info',
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Never write credentials or tokens to logs.
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.newPassword',
        '*.otp',
        '*.resetToken',
      ],
      censor: '[redacted]',
    },
  });
