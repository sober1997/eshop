import { readFileSync } from 'node:fs';
import { Kafka } from 'kafkajs';

const caCertificatePath = process.env.KAFKA_SSL_CA_PATH;

export const kafka = new Kafka({
  clientId: 'kafka-service',
  brokers: [process.env.KAFKA_BROKER!],
  ssl: caCertificatePath
    ? { ca: [readFileSync(caCertificatePath)] }
    : true,
  sasl: {
    mechanism: 'scram-sha-256',
    username: process.env.KAFKA_USERNAME!,
    password: process.env.KAFKA_PASSWORD!,
  },
});
