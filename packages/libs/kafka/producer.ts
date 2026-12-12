import type { Message, Producer } from 'kafkajs';
import { getKafka } from '../../utils/kafka';

// One producer per process, connected lazily and reconnected after a
// failure. It is idempotent: the broker drops duplicates of a batch the
// producer retries after a lost acknowledgement, and with one request in
// flight per broker a retry cannot overtake an earlier batch, so messages
// with the same key stay in order.
export type EventProducer = {
  send: (topic: string, messages: Message[]) => Promise<void>;
  disconnect: () => Promise<void>;
};

export const createProducer = (
  create: () => Producer = defaultProducer
): EventProducer => {
  let connected: Promise<Producer> | undefined;

  const get = () => {
    connected ??= (async () => {
      const producer = create();
      await producer.connect();
      return producer;
    })().catch((error) => {
      connected = undefined;
      throw error;
    });
    return connected;
  };

  return {
    async send(topic, messages) {
      if (messages.length === 0) return;
      const producer = await get();
      await producer.send({ topic, messages, acks: -1 });
    },
    async disconnect() {
      const pending = connected;
      connected = undefined;
      if (pending) await (await pending.catch(() => undefined))?.disconnect();
    },
  };
};

// A few quick retries ride out a leader change. Longer outages are left
// to the caller (the outbox relay backs off and records the failure):
// kafkajs's default of retrying a send for half a minute would hide the
// outage from the relay and hold its lease meanwhile.
const defaultProducer = () =>
  getKafka().producer({
    idempotent: true,
    maxInFlightRequests: 1,
    allowAutoTopicCreation: false,
    retry: { retries: 3, initialRetryTime: 200, maxRetryTime: 2_000 },
  });
