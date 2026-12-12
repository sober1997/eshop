import type { Consumer, IHeaders, KafkaMessage } from 'kafkajs';
import type { Logger } from 'pino';
import { Counter, Histogram, type Registry } from 'prom-client';
import {
  deadLetterTopic,
  isEnvelope,
  type EventEnvelope,
  type EventType,
} from '../events';
import { getKafka } from '../../utils/kafka';
import type { EventProducer } from './producer';

export type HandlerContext = {
  topic: string;
  partition: number;
  offset: string;
  key: string | undefined;
  logger: Logger;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type EventHandler = (
  event: EventEnvelope<any>,
  ctx: HandlerContext
) => Promise<void>;

export type RetryPolicy = {
  attempts: number;
  initialMs: number;
  maxMs: number;
};

// A handler is retried in place a few times (a database failover or a
// lost connection usually clears within a second or two). After that the
// message goes to the dead-letter topic, so one bad message cannot stop
// every message behind it on its partition.
export const defaultRetry: RetryPolicy = {
  attempts: 5,
  initialMs: 100,
  maxMs: 2_000,
};

export type MessageResult = 'ok' | 'ignored' | 'invalid' | 'dead-lettered';

export type ProcessDeps = {
  groupId: string;
  handlers: Partial<Record<EventType, EventHandler>>;
  producer: Pick<EventProducer, 'send'>;
  logger: Logger;
  retry?: RetryPolicy;
  sleep?: (ms: number) => Promise<void>;
  onHandled?: (event: EventEnvelope, seconds: number) => void;
};

const sleepFor = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const toDeadLetter = async (
  deps: ProcessDeps,
  input: { topic: string; partition: number; message: KafkaMessage },
  error: string
) => {
  const { topic, partition, message } = input;
  const headers: IHeaders = {
    ...message.headers,
    'x-error': error.slice(0, 500),
    'x-original-topic': topic,
    'x-original-partition': String(partition),
    'x-original-offset': message.offset,
    'x-consumer-group': deps.groupId,
    'x-failed-at': new Date().toISOString(),
  };
  // If this throws, the message is not committed: the consumer restarts
  // and sees it again rather than losing it.
  await deps.producer.send(deadLetterTopic(topic), [
    { key: message.key, value: message.value, headers },
  ]);
};

// Handles one message: parse, dispatch by event type, retry, dead-letter.
// Resolving means the offset may be committed.
export const processMessage = async (
  deps: ProcessDeps,
  input: { topic: string; partition: number; message: KafkaMessage }
): Promise<MessageResult> => {
  const { topic, partition, message } = input;
  const retry = deps.retry ?? defaultRetry;
  const sleep = deps.sleep ?? sleepFor;

  let event: unknown;
  try {
    event = JSON.parse(message.value?.toString() ?? '');
  } catch {
    event = undefined;
  }
  if (!isEnvelope(event)) {
    deps.logger.warn(
      { topic, partition, offset: message.offset },
      'not an event envelope; dead-lettered'
    );
    await toDeadLetter(deps, input, 'not an event envelope');
    return 'invalid';
  }

  // Types this consumer does not handle are skipped: producers can add
  // event types without breaking older consumers.
  const handler = deps.handlers[event.type];
  if (!handler) return 'ignored';

  const logger = deps.logger.child({
    eventId: event.id,
    eventType: event.type,
    topic,
    partition,
    offset: message.offset,
  });
  const ctx: HandlerContext = {
    topic,
    partition,
    offset: message.offset,
    key: message.key?.toString(),
    logger,
  };

  for (let attempt = 1; ; attempt++) {
    const started = process.hrtime.bigint();
    try {
      await handler(event, ctx);
      deps.onHandled?.(event, Number(process.hrtime.bigint() - started) / 1e9);
      return 'ok';
    } catch (err) {
      if (attempt >= retry.attempts) {
        logger.error(
          { err, attempt },
          'event failed after retries; dead-lettered'
        );
        await toDeadLetter(
          deps,
          input,
          err instanceof Error ? err.message : String(err)
        );
        return 'dead-lettered';
      }
      logger.warn({ err, attempt }, 'event handler failed; retrying');
      const backoff = Math.min(
        retry.maxMs,
        retry.initialMs * 2 ** (attempt - 1)
      );
      await sleep(backoff / 2 + Math.random() * (backoff / 2));
    }
  }
};

export type ConsumerOptions = {
  groupId: string;
  topics: string[];
  handlers: Partial<Record<EventType, EventHandler>>;
  producer: EventProducer;
  logger: Logger;
  registry: Registry;
  retry?: RetryPolicy;
  fromBeginning?: boolean;
  createConsumer?: (groupId: string) => Consumer;
};

export type RunningConsumer = {
  // For the readiness probe: joined its group and not crashed.
  ready: () => boolean;
  stop: () => Promise<void>;
};

export const startConsumer = async (
  options: ConsumerOptions
): Promise<RunningConsumer> => {
  const { groupId, logger, registry } = options;
  const consumer = (
    options.createConsumer ??
    ((id) =>
      getKafka().consumer({
        groupId: id,
        // Reconnect within seconds of Kafka coming back, instead of the
        // default backoff that grows to half a minute.
        retry: { initialRetryTime: 300, maxRetryTime: 5_000, retries: 10 },
      }))
  )(groupId);

  // Shared by every consumer in the process (labelled by group), and
  // reused when a consumer is started again after a failed start.
  const metric = <M>(name: string, create: () => M): M =>
    (registry.getSingleMetric(name) as M | undefined) ?? create();

  const messages = metric(
    'kafka_messages_total',
    () =>
      new Counter({
        name: 'kafka_messages_total',
        help: 'Kafka messages handled, by outcome',
        labelNames: ['group', 'topic', 'result'] as const,
        registers: [registry],
      })
  );
  const handleSeconds = metric(
    'kafka_event_handle_seconds',
    () =>
      new Histogram({
        name: 'kafka_event_handle_seconds',
        help: 'Time an event handler took, including retries',
        labelNames: ['group', 'type'] as const,
        buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
        registers: [registry],
      })
  );
  // From the event happening (occurredAt) to this consumer finishing it:
  // the end-to-end delay of the asynchronous workflow.
  const eventAge = metric(
    'kafka_event_age_seconds',
    () =>
      new Histogram({
        name: 'kafka_event_age_seconds',
        help: 'Seconds from an event occurring to this consumer handling it',
        labelNames: ['group', 'type'] as const,
        buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
        registers: [registry],
      })
  );

  let ready = false;
  consumer.on(consumer.events.GROUP_JOIN, () => {
    ready = true;
  });
  consumer.on(consumer.events.CRASH, (e) => {
    ready = false;
    logger.error(
      { err: e.payload.error, restart: e.payload.restart },
      'kafka consumer crashed'
    );
  });

  const deps: ProcessDeps = {
    groupId,
    handlers: options.handlers,
    producer: options.producer,
    logger: logger.child({ consumerGroup: groupId }),
    retry: options.retry,
    onHandled: (event, seconds) => {
      handleSeconds.observe({ group: groupId, type: event.type }, seconds);
      const age = (Date.now() - Date.parse(event.occurredAt)) / 1000;
      if (Number.isFinite(age) && age >= 0)
        eventAge.observe({ group: groupId, type: event.type }, age);
    },
  };

  await consumer.connect();
  // Where a new group starts: only new messages by default. A group that
  // can rebuild state from history (analytics) opts in to the beginning;
  // one with outside effects (emails) must not replay a week of them.
  await consumer.subscribe({
    topics: options.topics,
    fromBeginning: options.fromBeginning ?? false,
  });
  await consumer.run({
    // Offsets are committed only after eachMessage resolves, so a crash
    // mid-message means it is delivered again (at least once); handlers
    // make the repeat harmless.
    eachMessage: async ({ topic, partition, message }) => {
      const result = await processMessage(deps, { topic, partition, message });
      messages.inc({ group: groupId, topic, result });
    },
  });

  return {
    ready: () => ready,
    stop: async () => {
      ready = false;
      await consumer.disconnect();
    },
  };
};

// Starts the consumer, retrying with backoff until Kafka is reachable, so
// a service that boots during a Kafka outage starts consuming once Kafka
// is back instead of never. (After the first connection, kafkajs itself
// reconnects and restarts the consumer on failures.)
export const keepConsumerRunning = (
  options: ConsumerOptions & { maxBackoffMs?: number }
): RunningConsumer => {
  let running: RunningConsumer | undefined;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let attempt = 0;

  const tryStart = async () => {
    try {
      const started = await startConsumer(options);
      if (stopped) await started.stop();
      else running = started;
    } catch (err) {
      if (stopped) return;
      attempt++;
      const delay = Math.min(
        options.maxBackoffMs ?? 30_000,
        1_000 * 2 ** (attempt - 1)
      );
      options.logger.warn(
        { err, groupId: options.groupId, retryInMs: delay },
        'kafka consumer could not start; retrying'
      );
      timer = setTimeout(() => void tryStart(), delay);
    }
  };
  void tryStart();

  return {
    ready: () => running?.ready() ?? false,
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running?.stop();
    },
  };
};
