'use server';
import { randomUUID } from 'node:crypto';
import type { Producer } from 'kafkajs';
import {
  envelope,
  topics,
  userActivityActions,
  type UserActivity,
} from 'packages/libs/events';
import { getKafka } from 'packages/utils/kafka';

// One long-lived producer per server process. Connecting and disconnecting
// for every event costs a TCP + SASL handshake per click.
let producerReady: Promise<Producer> | undefined;

const getProducer = () => {
  producerReady ??= (async () => {
    const producer = getKafka().producer();
    await producer.connect();
    return producer;
  })().catch((error) => {
    producerReady = undefined; // retry on the next event
    throw error;
  });
  return producerReady;
};

const validActions = new Set<string>(userActivityActions);

export async function sendKafkaEvent(eventData: {
  userId?: string;
  productId?: string;
  shopId?: string;
  action: string;
  device?: string;
  country: string;
  city?: string;
}) {
  // A server action can be called with anything; drop what analytics
  // would reject anyway.
  if (!validActions.has(eventData.action)) return;

  try {
    const producer = await getProducer();
    const event = envelope<UserActivity>('UserActivity', eventData as UserActivity);
    await producer.send({
      topic: topics.userActivity,
      // Keyed by user, so one user's events are consumed in order.
      messages: [{ key: eventData.userId ?? randomUUID(), value: JSON.stringify(event) }],
    });
  } catch (error) {
    // Analytics must never break the shopping flow, so failures are logged
    // and dropped.
    console.error('Failed to send analytics event:', error);
  }
}
