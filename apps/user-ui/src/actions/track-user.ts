'use server';
import type { Producer } from 'kafkajs';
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

export async function sendKafkaEvent(eventData: {
  userId?: string;
  productId?: string;
  shopId?: string;
  action: string;
  device?: string;
  country: string;
  city?: string;
}) {
  try {
    const producer = await getProducer();
    await producer.send({
      topic: 'users-events',
      messages: [{ value: JSON.stringify(eventData) }],
    });
  } catch (error) {
    // Analytics must never break the shopping flow, so failures are logged
    // and dropped.
    console.error('Failed to send analytics event:', error);
  }
}
