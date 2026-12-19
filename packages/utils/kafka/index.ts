import { readFileSync } from 'node:fs';
import { Kafka, type KafkaConfig } from 'kafkajs';
import { kafkaEnv, loadEnv } from '../../libs/config';

// Build the client from the environment, so the same code talks to a local
// plaintext broker (docker compose, CI) or a managed broker with SASL/TLS.
export const buildKafkaConfig = (
  clientId: string,
  source: NodeJS.ProcessEnv = process.env
): KafkaConfig => {
  const env = loadEnv(kafkaEnv, source);
  const useSasl = Boolean(env.KAFKA_USERNAME);
  // TLS defaults to on whenever SASL is used, so credentials are never sent
  // in clear text unless KAFKA_SSL=false is set explicitly.
  const useSsl = env.KAFKA_SSL ?? useSasl;

  const config: KafkaConfig = { clientId, brokers: env.KAFKA_BROKER };

  if (useSsl) {
    // Certificate verification stays on. A private CA is trusted by adding
    // it, never by disabling verification.
    config.ssl = env.KAFKA_SSL_CA_PATH
      ? { ca: [readFileSync(env.KAFKA_SSL_CA_PATH)] }
      : true;
  }

  if (useSasl) {
    if (!env.KAFKA_PASSWORD) {
      throw new Error('KAFKA_PASSWORD is required when KAFKA_USERNAME is set');
    }
    config.sasl = {
      mechanism: env.KAFKA_SASL_MECHANISM,
      username: env.KAFKA_USERNAME!,
      password: env.KAFKA_PASSWORD,
    } as KafkaConfig['sasl'];
  }

  return config;
};

// Created on first use rather than at import time, so importing this module
// (e.g. from a Next.js server action during a build) never requires Kafka
// configuration to be present.
let client: Kafka | undefined;

export const getKafka = (): Kafka => {
  client ??= new Kafka(
    buildKafkaConfig(process.env.KAFKA_CLIENT_ID ?? 'eshop')
  );
  return client;
};
