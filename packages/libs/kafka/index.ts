import { deadLetterTopic, topics } from '../events';
import { getKafka } from '../../utils/kafka';

export { getKafka };
export { createProducer, type EventProducer } from './producer';
export {
  startConsumer,
  keepConsumerRunning,
  processMessage,
  defaultRetry,
  type EventHandler,
  type HandlerContext,
  type RunningConsumer,
} from './consumer';
export { processOnce, processOnceAfter } from './dedupe';
export {
  outboxRecord,
  createOutboxRelay,
  startOutboxRelay,
  type OutboxRelay,
} from './outbox';

// Every topic the services use, with its dead-letter topic. Brokers run
// with automatic topic creation off, so these are created up front:
// by kafka-init in docker compose, and by tests through ensureTopics.
export const allTopics = Object.values(topics).flatMap((t) => [
  t,
  deadLetterTopic(t),
]);

export const ensureTopics = async (partitions = 3) => {
  const admin = getKafka().admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const missing = allTopics.filter((t) => !existing.has(t));
    if (missing.length) {
      await admin.createTopics({
        waitForLeaders: true,
        topics: missing.map((topic) => ({
          topic,
          numPartitions: partitions,
          replicationFactor: 1,
        })),
      });
    }
  } finally {
    await admin.disconnect();
  }
};
