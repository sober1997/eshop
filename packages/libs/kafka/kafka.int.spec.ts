import { randomUUID } from 'node:crypto';
import { Kafka, logLevel } from 'kafkajs';
import type { MongoClient, Db } from 'mongodb';
import pino from 'pino';
import { Registry } from 'prom-client';
import {
  connectMongo,
  migrate,
  mongoUrl,
  startKafka,
  startMongo,
  startRedis,
  type StartedMongoDBContainer,
  type StartedRedisContainer,
  type StartedTestContainer,
} from '@packages/testing/containers';
import { envelope, type EventEnvelope } from '../events';

// The event backbone against real Kafka, MongoDB and Redis: the outbox
// relay, at-least-once delivery made harmless by deduplication, and
// dead-lettering.

let mongo: StartedMongoDBContainer;
let redisContainer: StartedRedisContainer;
let kafkaContainer: StartedTestContainer;
let client: MongoClient;
let db: Db;
let lib: typeof import('./index');
let prisma: typeof import('../prisma').default;
let redis: typeof import('../redis').default;

const logger = pino({ level: 'silent' });
const TOPIC = 'order-events';

beforeAll(async () => {
  let kafka: { container: StartedTestContainer; broker: string };
  [mongo, redisContainer, kafka] = await Promise.all([
    startMongo(),
    startRedis(),
    startKafka(),
  ]);
  kafkaContainer = kafka.container;
  process.env.DATABASE_URL = mongoUrl(mongo, 'eshop_kafka_test');
  process.env.REDIS_DATABASE_URI = redisContainer.getConnectionUrl();
  process.env.KAFKA_BROKER = kafka.broker;
  process.env.KAFKAJS_NO_PARTITIONER_WARNING = '1';

  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);

  // Loaded only now: the clients read their URLs when first imported.
  // (require, not import(): under nodenext a relative import() would need
  // a .js extension that Jest, running the .ts sources, cannot resolve.)
  lib = require('./index');
  prisma = require('../prisma').default;
  redis = require('../redis').default;
  await lib.ensureTopics();
}, 240_000);

afterAll(async () => {
  await prisma?.$disconnect();
  redis?.disconnect();
  await client?.close();
  await Promise.all([
    mongo?.stop(),
    redisContainer?.stop(),
    kafkaContainer?.stop(),
  ]);
});

const until = async (
  check: () => Promise<boolean> | boolean,
  timeoutMs = 30_000
) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 100));
  }
};

const addToOutbox = async (source: string, orderId: string, count: number) => {
  const events: EventEnvelope[] = [];
  for (let i = 0; i < count; i++) {
    const event = envelope('OrderPlaced', { orderId, seq: i });
    events.push(event);
    await prisma.outbox_events.create({
      data: lib.outboxRecord(source, TOPIC, orderId, event),
    });
  }
  return events;
};

// Collects every event a fresh consumer group sees on the order topic.
const collect = async (types: EventEnvelope['type'][] = ['OrderPlaced']) => {
  const seen: { event: EventEnvelope; key?: string; partition: number }[] = [];
  const producer = lib.createProducer();
  const handler = async (
    event: EventEnvelope,
    ctx: { key?: string; partition: number }
  ) => {
    seen.push({ event, key: ctx.key, partition: ctx.partition });
  };
  const consumer = await lib.startConsumer({
    groupId: `collector-${randomUUID()}`,
    topics: [TOPIC],
    handlers: Object.fromEntries(types.map((t) => [t, handler])),
    producer,
    logger,
    registry: new Registry(),
    fromBeginning: true,
  });
  await until(() => consumer.ready());
  return {
    seen,
    stop: async () => {
      await consumer.stop();
      await producer.disconnect();
    },
  };
};

describe('outbox relay', () => {
  it('publishes pending events in order, keyed by order id, and marks them published', async () => {
    const source = `relay-order-${randomUUID()}`;
    const orderId = randomUUID();
    const events = await addToOutbox(source, orderId, 5);
    const collector = await collect();
    const producer = lib.createProducer();
    try {
      const relay = lib.createOutboxRelay({ source, producer, redis, logger });
      expect(await relay.publishPending()).toBe(5);
      expect(await relay.publishPending()).toBe(0);

      await until(
        () => collector.seen.filter((s) => s.key === orderId).length === 5
      );
      const mine = collector.seen.filter((s) => s.key === orderId);
      expect(mine.map((s) => s.event.id)).toEqual(events.map((e) => e.id));
      expect(new Set(mine.map((s) => s.partition)).size).toBe(1);
      expect(
        await prisma.outbox_events.count({
          where: { source, status: 'pending' },
        })
      ).toBe(0);
    } finally {
      await producer.disconnect();
      await collector.stop();
    }
  });

  it('keeps events pending while Kafka is unreachable and publishes them once it is back', async () => {
    const source = `relay-outage-${randomUUID()}`;
    await addToOutbox(source, randomUUID(), 3);

    // A broker address nothing listens on stands in for a Kafka outage.
    const unreachable = lib.createProducer(() =>
      new Kafka({
        brokers: ['localhost:1'],
        connectionTimeout: 300,
        retry: { retries: 0 },
        logLevel: logLevel.NOTHING,
      }).producer()
    );
    const down = lib.createOutboxRelay({
      source,
      producer: unreachable,
      redis,
      logger,
    });
    await expect(down.publishPending()).rejects.toThrow();

    const waiting = await prisma.outbox_events.findMany({ where: { source } });
    expect(waiting.map((e) => e.status)).toEqual([
      'pending',
      'pending',
      'pending',
    ]);
    expect(waiting.every((e) => e.attempts === 1 && e.lastError)).toBe(true);

    const producer = lib.createProducer();
    try {
      const up = lib.createOutboxRelay({ source, producer, redis, logger });
      expect(await up.publishPending()).toBe(3);
      expect(
        await prisma.outbox_events.count({
          where: { source, status: 'published' },
        })
      ).toBe(3);
    } finally {
      await producer.disconnect();
    }
  });

  it('publishes each event once when two replicas run the relay', async () => {
    const source = `relay-replicas-${randomUUID()}`;
    const orderId = randomUUID();
    const collector = await collect();
    const producers = [lib.createProducer(), lib.createProducer()];
    // Both loops run; the lease lets one publish.
    const relays = producers.map((producer) =>
      lib.startOutboxRelay({ source, producer, redis, logger, idleMs: 20 })
    );
    try {
      const events = await addToOutbox(source, orderId, 20);
      await until(
        () => collector.seen.filter((s) => s.key === orderId).length >= 20
      );
      // Give a second copy, if any, time to arrive.
      await new Promise((r) => setTimeout(r, 1500));
      const ids = collector.seen
        .filter((s) => s.key === orderId)
        .map((s) => s.event.id);
      expect(ids).toEqual(events.map((e) => e.id));
    } finally {
      await Promise.all(relays.map((r) => r.stop()));
      await Promise.all(producers.map((p) => p.disconnect()));
      await collector.stop();
    }
  });
});

describe('consumers', () => {
  const statsKey = { shopId: '000000000000000000000001', day: '2026-12-11' };

  it('applies a redelivered event once', async () => {
    const event = envelope('OrderPlaced', { orderId: randomUUID() });
    const apply = () =>
      lib.processOnce('test-analytics', event.id, async (tx) => {
        await tx.shop_daily_stats.upsert({
          where: { shopId_day: statsKey },
          create: { ...statsKey, ordersPlaced: 1 },
          update: { ordersPlaced: { increment: 1 } },
        });
      });

    // The same event delivered five times, partly at once.
    const results = [
      ...(await Promise.all([apply(), apply(), apply()])),
      await apply(),
      await apply(),
    ];

    expect(results.filter(Boolean)).toHaveLength(1);
    const stats = await prisma.shop_daily_stats.findUnique({
      where: { shopId_day: statsKey },
    });
    expect(stats?.ordersPlaced).toBe(1);
  });

  it('does not mistake a unique violation in the work for a repeat delivery', async () => {
    const key = { shopId: '000000000000000000000002', day: '2026-12-11' };
    await prisma.shop_daily_stats.create({ data: key });
    const event = envelope('OrderPlaced', { orderId: randomUUID() });

    // The work collides with an existing row, as two racing upserts can.
    const attempt = lib.processOnce('test-analytics', event.id, async (tx) => {
      await tx.shop_daily_stats.create({ data: key });
    });

    await expect(attempt).rejects.toMatchObject({ code: 'P2002' });
    // Not recorded, so the consumer's retry will run it again.
    expect(
      await prisma.processed_events.count({ where: { eventId: event.id } })
    ).toBe(0);
  });

  it('dead-letters a message that keeps failing and goes on with the next one', async () => {
    const orderId = randomUUID();
    const poison = envelope('OrderPlaced', { orderId, poison: true });
    const fine = envelope('OrderPlaced', { orderId, poison: false });
    const handled: string[] = [];
    const producer = lib.createProducer();
    const groupId = `dlq-test-${randomUUID()}`;
    const consumer = await lib.startConsumer({
      groupId,
      topics: [TOPIC],
      producer,
      logger,
      registry: new Registry(),
      fromBeginning: true,
      retry: { attempts: 3, initialMs: 10, maxMs: 20 },
      handlers: {
        OrderPlaced: async (event) => {
          if ((event.data as { orderId: string }).orderId !== orderId) return;
          if ((event.data as { poison: boolean }).poison)
            throw new Error('cannot process this order');
          handled.push(event.id);
        },
      },
    });

    const dead: { value: string; headers: Record<string, string> }[] = [];
    const dlqReader = new Kafka({
      brokers: [process.env.KAFKA_BROKER!],
      logLevel: logLevel.NOTHING,
    }).consumer({
      groupId: `dlq-reader-${randomUUID()}`,
    });
    await dlqReader.connect();
    await dlqReader.subscribe({
      topic: 'order-events.dlq',
      fromBeginning: true,
    });
    await dlqReader.run({
      eachMessage: async ({ message }) => {
        dead.push({
          value: message.value!.toString(),
          headers: Object.fromEntries(
            Object.entries(message.headers ?? {}).map(([k, v]) => [
              k,
              String(v),
            ])
          ),
        });
      },
    });

    try {
      await until(() => consumer.ready());
      // Same key, so both land on one partition, poison first.
      await producer.send(TOPIC, [
        { key: orderId, value: JSON.stringify(poison) },
        { key: orderId, value: JSON.stringify(fine) },
      ]);

      await until(() => handled.includes(fine.id));
      await until(() => dead.some((d) => d.value.includes(poison.id)));
      const letter = dead.find((d) => d.value.includes(poison.id))!;
      expect(letter.headers).toMatchObject({
        'x-error': 'cannot process this order',
        'x-original-topic': TOPIC,
        'x-consumer-group': groupId,
      });
    } finally {
      await dlqReader.disconnect();
      await consumer.stop();
      await producer.disconnect();
    }
  });
});
