import Redis from 'ioredis';
import { loadEnv, redisEnv } from '../config';

const env = loadEnv(redisEnv);

// rediss:// URLs (e.g. Upstash) enable TLS; redis:// is plaintext for the
// local container.
const redis = new Redis(env.REDIS_DATABASE_URI, {
  maxRetriesPerRequest: 3,
});

export default redis;
