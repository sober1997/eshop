import { buildKafkaConfig } from './index';

describe('buildKafkaConfig', () => {
  it('uses plaintext without credentials (local broker)', () => {
    const config = buildKafkaConfig('test', {
      KAFKA_BROKER: 'localhost:9092,localhost:9093',
    });

    expect(config.brokers).toEqual(['localhost:9092', 'localhost:9093']);
    expect(config.ssl).toBeUndefined();
    expect(config.sasl).toBeUndefined();
  });

  it('enables SASL and TLS together when credentials are set', () => {
    const config = buildKafkaConfig('test', {
      KAFKA_BROKER: 'broker.example.com:14608',
      KAFKA_USERNAME: 'user',
      KAFKA_PASSWORD: 'secret',
    });

    expect(config.ssl).toBe(true);
    expect(config.sasl).toEqual({
      mechanism: 'scram-sha-256',
      username: 'user',
      password: 'secret',
    });
  });

  it('allows TLS to be turned off explicitly', () => {
    const config = buildKafkaConfig('test', {
      KAFKA_BROKER: 'kafka:29092',
      KAFKA_USERNAME: 'user',
      KAFKA_PASSWORD: 'secret',
      KAFKA_SSL: 'false',
    });

    expect(config.ssl).toBeUndefined();
    expect(config.sasl).toBeDefined();
  });

  it('refuses a username without a password', () => {
    expect(() =>
      buildKafkaConfig('test', {
        KAFKA_BROKER: 'kafka:29092',
        KAFKA_USERNAME: 'user',
      })
    ).toThrow(/KAFKA_PASSWORD/);
  });
});
