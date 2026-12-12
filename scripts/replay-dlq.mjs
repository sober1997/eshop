// Replays dead-lettered messages to the topic they came from, once the bug
// that sent them there is fixed.
//
//   npm run kafka:replay-dlq -- --topic order-events
//   npm run kafka:replay-dlq -- --topic order-events --group notifications
//   npm run kafka:replay-dlq -- --topic order-events --dry-run
//
// --group keeps only messages that group failed on (x-consumer-group
// header). A replayed message reaches every group on the topic again;
// that is safe because consumers skip event ids they have processed.
// Reads the dead-letter topic up to its current end, then exits. Uses
// KAFKA_BROKER (plaintext, e.g. the local broker).
import { randomUUID } from 'node:crypto';
import { Kafka, logLevel } from 'kafkajs';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const topic = option('topic');
const group = option('group');
const dryRun = args.includes('--dry-run');
if (!topic) {
  console.error(
    'Usage: replay-dlq --topic <topic> [--group <consumer group>] [--dry-run]'
  );
  process.exit(1);
}
const dlq = `${topic}.dlq`;
const brokers = (process.env.KAFKA_BROKER ?? 'localhost:9092').split(',');

const kafka = new Kafka({
  clientId: 'replay-dlq',
  brokers,
  logLevel: logLevel.WARN,
});
const admin = kafka.admin();
const producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
// A throwaway group: reading the dead-letter topic must not move any
// real group's offsets.
const consumer = kafka.consumer({ groupId: `replay-dlq-${randomUUID()}` });

await admin.connect();
const ends = new Map(
  (await admin.fetchTopicOffsets(dlq)).map((p) => [p.partition, BigInt(p.high)])
);
await admin.disconnect();
const remaining = new Set(
  [...ends].filter(([, high]) => high > 0n).map(([p]) => p)
);
if (remaining.size === 0) {
  console.log(`${dlq} is empty`);
  process.exit(0);
}

let replayed = 0;
let skipped = 0;
await producer.connect();
await consumer.connect();
await consumer.subscribe({ topic: dlq, fromBeginning: true });

const done = new Promise((resolve) => {
  consumer.run({
    eachMessage: async ({ partition, message }) => {
      const headers = Object.fromEntries(
        Object.entries(message.headers ?? {}).map(([k, v]) => [
          k,
          v?.toString(),
        ])
      );
      if (group && headers['x-consumer-group'] !== group) {
        skipped++;
      } else {
        console.log(
          `${dryRun ? 'would replay' : 'replaying'} ${dlq}[${partition}]@${
            message.offset
          } ` +
            `(failed in ${headers['x-consumer-group']}: ${headers['x-error']})`
        );
        if (!dryRun) {
          await producer.send({
            topic,
            acks: -1,
            messages: [
              {
                key: message.key,
                value: message.value,
                headers: {
                  'event-type': headers['event-type'] ?? '',
                  'x-replayed-from': `${dlq}[${partition}]@${message.offset}`,
                },
              },
            ],
          });
        }
        replayed++;
      }
      if (BigInt(message.offset) + 1n >= ends.get(partition)) {
        remaining.delete(partition);
        if (remaining.size === 0) resolve();
      }
    },
  });
});

await done;
await consumer.disconnect();
await producer.disconnect();
console.log(
  `${
    dryRun ? 'would replay' : 'replayed'
  } ${replayed}, skipped ${skipped} (other groups)`
);
