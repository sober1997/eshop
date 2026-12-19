import 'dotenv/config';
import { z } from 'zod';

// Each service declares the environment it needs by combining these shapes,
// and loadEnv() validates it once at startup. A missing or malformed
// variable stops the process with a message naming it, instead of failing
// later on the first request that happens to use it.

const splitList = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const booleanString = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

export const httpEnv = {
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:3001')
    .transform(splitList),
};

export const mongoEnv = {
  DATABASE_URL: z.string().startsWith('mongodb'),
};

export const redisEnv = {
  REDIS_DATABASE_URI: z.string().regex(/^rediss?:\/\//),
};

export const jwtEnv = {
  ACCESS_TOKEN_SECRET: z.string().min(32),
  REFRESH_TOKEN_SECRET: z.string().min(32),
};

export const kafkaEnv = {
  KAFKA_BROKER: z
    .string()
    .transform(splitList)
    .pipe(z.array(z.string()).min(1)),
  // SASL is used only when a username is set: a local broker needs neither
  // credentials nor TLS, a managed one (e.g. Aiven) needs both.
  KAFKA_USERNAME: z.string().optional(),
  KAFKA_PASSWORD: z.string().optional(),
  KAFKA_SASL_MECHANISM: z
    .enum(['plain', 'scram-sha-256', 'scram-sha-512'])
    .default('scram-sha-256'),
  KAFKA_SSL: booleanString.optional(),
  KAFKA_SSL_CA_PATH: z.string().optional(),
};

// SMTP. Locally Mailpit catches everything (localhost:1025, web UI on
// :8025); a real provider needs SMTP_SERVICE or a host, plus credentials.
export const smtpEnv = {
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_SERVICE: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().default('no-reply@eshop.local'),
};

export const loadEnv = <T extends z.ZodRawShape>(
  shape: T,
  source: NodeJS.ProcessEnv = process.env
): z.infer<z.ZodObject<T>> => {
  const result = z.object(shape).safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
};
