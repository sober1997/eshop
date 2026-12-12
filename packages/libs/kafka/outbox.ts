import type Redis from 'ioredis';
import type { Message } from 'kafkajs';
import type { Logger } from 'pino';
import { Counter, Gauge, type Registry } from 'prom-client';
import type { EventEnvelope } from '../events';
import prisma from '../prisma';
import { createLease } from '../redis/lease';
import type { EventProducer } from './producer';

// Transactional outbox. A service that changes data and must announce it
// writes the event to outbox_events in the same MongoDB transaction as the
// change, so the event exists if and only if the change committed. The
// relay below then publishes pending events to Kafka.
//
// Delivery is at least once: if the relay dies after Kafka accepted a
// batch but before marking it published, the batch is sent again, and
// consumers skip the repeats by event id. If Kafka is down, events wait in
// the outbox and the service keeps taking orders.

export const outboxRecord = (
  source: string,
  topic: string,
  key: string,
  event: EventEnvelope
) => ({
  source,
  topic,
  key,
  type: event.type,
  payload: event as object,
});

export type RelayOptions = {
  source: string;
  producer: Pick<EventProducer, 'send'>;
  redis: Redis;
  logger: Logger;
  registry?: Registry;
  batchSize?: number;
  // Pause between polls when nothing is pending.
  idleMs?: number;
  leaseMs?: number;
  maxBackoffMs?: number;
};

export type OutboxRelay = {
  // One poll-and-publish pass; returns how many events it published.
  publishPending: () => Promise<number>;
  stop: () => Promise<void>;
};

export const createOutboxRelay = (options: RelayOptions): OutboxRelay => {
  const { source, producer } = options;
  const batchSize = options.batchSize ?? 100;
  const registers = options.registry ? [options.registry] : [];

  const published = new Counter({
    name: 'outbox_events_published_total',
    help: 'Outbox events published to Kafka',
    labelNames: ['source'] as const,
    registers,
  });
  const failures = new Counter({
    name: 'outbox_publish_failures_total',
    help: 'Failed attempts to publish a batch of outbox events',
    labelNames: ['source'] as const,
    registers,
  });
  // Read at scrape time. A growing backlog or age means the relay is
  // stuck (Kafka down, no replica holding the lease).
  new Gauge({
    name: 'outbox_pending_events',
    help: 'Outbox events not yet published',
    labelNames: ['source'] as const,
    registers,
    async collect() {
      this.set(
        { source },
        await prisma.outbox_events.count({
          where: { source, status: 'pending' },
        })
      );
    },
  });
  new Gauge({
    name: 'outbox_oldest_pending_age_seconds',
    help: 'Age of the oldest unpublished outbox event',
    labelNames: ['source'] as const,
    registers,
    async collect() {
      const oldest = await prisma.outbox_events.findFirst({
        where: { source, status: 'pending' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { createdAt: true },
      });
      this.set(
        { source },
        oldest ? (Date.now() - oldest.createdAt.getTime()) / 1000 : 0
      );
    },
  });

  const publishPending = async () => {
    const events = await prisma.outbox_events.findMany({
      where: { source, status: 'pending' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: batchSize,
    });
    if (events.length === 0) return 0;

    // One send per topic, in outbox order. The producer allows one request
    // in flight, so events with the same key reach Kafka in this order.
    const byTopic = new Map<string, typeof events>();
    for (const event of events) {
      byTopic.set(event.topic, [...(byTopic.get(event.topic) ?? []), event]);
    }

    let count = 0;
    for (const [topic, batch] of byTopic) {
      const ids = batch.map((e) => e.id);
      const messages: Message[] = batch.map((e) => ({
        key: e.key,
        value: JSON.stringify(e.payload),
        headers: {
          'event-type': e.type,
          'event-id': String((e.payload as { id?: string })?.id ?? e.id),
        },
      }));
      try {
        await producer.send(topic, messages);
      } catch (error) {
        failures.inc({ source });
        await prisma.outbox_events.updateMany({
          where: { id: { in: ids } },
          data: {
            attempts: { increment: 1 },
            lastError: String((error as Error)?.message ?? error).slice(0, 500),
          },
        });
        throw error;
      }
      await prisma.outbox_events.updateMany({
        where: { id: { in: ids } },
        data: { status: 'published', publishedAt: new Date() },
      });
      published.inc({ source }, batch.length);
      count += batch.length;
    }
    return count;
  };

  return { publishPending, stop: async () => undefined };
};

// Runs the relay in a loop on the replica holding the lease. Other
// replicas wait and take over within leaseMs if the holder disappears.
export const startOutboxRelay = (options: RelayOptions): OutboxRelay => {
  const relay = createOutboxRelay(options);
  const { logger, source } = options;
  const idleMs = options.idleMs ?? 200;
  const leaseMs = options.leaseMs ?? 15_000;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const lease = createLease(
    options.redis,
    `lease:outbox-relay:${source}`,
    leaseMs
  );

  let stopped = false;
  let failuresInARow = 0;
  let leading = false;
  // Pauses end early on stop(), so shutdown never waits out a backoff.
  let wake = () => undefined as void;
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  const loop = (async () => {
    while (!stopped) {
      try {
        const holding = await lease.hold();
        if (holding !== leading) {
          leading = holding;
          logger.info(
            { source },
            holding
              ? 'outbox relay: now publishing'
              : 'outbox relay: standing by'
          );
        }
        if (!holding) {
          await pause(leaseMs / 3);
          continue;
        }
        const count = await relay.publishPending();
        if (failuresInARow > 0)
          logger.info({ source }, 'outbox relay: publishing again');
        failuresInARow = 0;
        if (count === 0) await pause(idleMs);
      } catch (err) {
        failuresInARow++;
        const backoff = Math.min(maxBackoffMs, 250 * 2 ** failuresInARow);
        logger.warn(
          { err, source, failuresInARow, retryInMs: backoff },
          'outbox relay: publish failed'
        );
        await pause(backoff);
      }
    }
  })();

  return {
    publishPending: relay.publishPending,
    stop: async () => {
      stopped = true;
      wake();
      await loop;
      await lease.release().catch(() => undefined);
    },
  };
};
