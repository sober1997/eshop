import { z } from 'zod';
import { httpEnv, kafkaEnv, loadEnv } from './index';

describe('loadEnv', () => {
  it('applies defaults and splits comma-separated lists', () => {
    const env = loadEnv(httpEnv, {
      CORS_ORIGINS: 'http://a.test, http://b.test,',
    });

    expect(env.NODE_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('names every missing or invalid variable in one error', () => {
    const shape = {
      DATABASE_URL: z.string().startsWith('mongodb'),
      PORT: z.coerce.number().int(),
    };

    expect(() =>
      loadEnv(shape, { DATABASE_URL: 'postgres://x', PORT: 'abc' })
    ).toThrow(/DATABASE_URL[\s\S]*PORT/);
  });

  it('rejects an empty broker list', () => {
    expect(() => loadEnv(kafkaEnv, { KAFKA_BROKER: ' , ' })).toThrow(
      /KAFKA_BROKER/
    );
  });
});
