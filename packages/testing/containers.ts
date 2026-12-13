import { createServer } from 'node:net';
import * as os from 'node:os';
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import {
  MongoDBContainer,
  type StartedMongoDBContainer,
} from '@testcontainers/mongodb';
import {
  RedisContainer,
  type StartedRedisContainer,
} from '@testcontainers/redis';
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from 'testcontainers';
import { MongoClient, type Db } from 'mongodb';

// Containers for integration tests (Docker required). Images match
// docker-compose.yml, so tests run against the versions used locally.

export const startMongo = () => new MongoDBContainer('mongo:8.0').start();
export const startRedis = () => new RedisContainer('redis:7.4-alpine').start();

// MongoDB with Atlas Search and Vector Search (mongot), as in
// docker-compose.yml. Slower to start than plain mongo, so only tests of
// search use it. A single-node replica set: transactions work too.
export const startAtlasLocal = async (): Promise<{
  container: StartedTestContainer;
  url: (database: string) => string;
}> => {
  const container = await new GenericContainer(
    'mongodb/mongodb-atlas-local:8.0'
  )
    .withExposedPorts(27017)
    .withWaitStrategy(Wait.forHealthCheck())
    .withStartupTimeout(180_000)
    .start();
  return {
    container,
    url: (database) =>
      `mongodb://${container.getHost()}:${container.getMappedPort(27017)}/${database}?directConnection=true`,
  };
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

// A single-node Kafka (KRaft) from the official image. Clients connect to
// the address the broker advertises, so it listens on a free host port
// mapped to the same port in the container and advertises that.
export const startKafka = async (): Promise<{
  container: StartedTestContainer;
  broker: string;
}> => {
  const port = await freePort();
  const container = await new GenericContainer('apache/kafka:3.9.1')
    .withExposedPorts({ container: port, host: port })
    .withEnvironment({
      KAFKA_NODE_ID: '1',
      KAFKA_PROCESS_ROLES: 'broker,controller',
      KAFKA_LISTENERS: `PLAINTEXT://:${port},CONTROLLER://:9093`,
      KAFKA_ADVERTISED_LISTENERS: `PLAINTEXT://localhost:${port}`,
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP:
        'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT',
      KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
      KAFKA_INTER_BROKER_LISTENER_NAME: 'PLAINTEXT',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
      // One partition instead of 50 for the consumer offsets topic, so the
      // first consumer group does not wait while it is created.
      KAFKA_OFFSETS_TOPIC_NUM_PARTITIONS: '1',
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0',
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false',
    })
    .withWaitStrategy(Wait.forLogMessage(/Kafka Server started/))
    .start();
  return { container, broker: `localhost:${port}` };
};

// The mongodb driver loads `os` with a dynamic import(), which Jest's
// CommonJS sandbox cannot run; without it the connection handshake has no
// metadata and MongoDB 8 rejects it. Hand the module over directly.
export const connectMongo = async (
  url: string
): Promise<{ client: MongoClient; db: Db }> => {
  const client = new MongoClient(url, { runtimeAdapters: { os } });
  await client.connect();
  return { client, db: client.db() };
};

// Applies the real migrations: validators and indexes (the unique ones in
// particular) are part of what integration tests check.
export const migrate = async (db: Db) => {
  const dir = join(__dirname, '../../migrations');
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .sort()) {
    await require(join(dir, file)).up(db);
  }
};

export const mongoUrl = (mongo: StartedMongoDBContainer, database: string) =>
  `${mongo.getConnectionString()}/${database}?directConnection=true`;

export type {
  StartedMongoDBContainer,
  StartedRedisContainer,
  StartedTestContainer,
};
