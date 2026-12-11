import { getKafka } from '@packages/utils/kafka';
import {
  analyticsActions,
  processAnalyticsEvent,
  type AnalyticsEvent,
} from './services/analytics.service';

const consumer = getKafka().consumer({ groupId: 'user-events-group' });

const eventQueue: AnalyticsEvent[] = [];
const validActions = new Set<string>(analyticsActions);
let isProcessingQueue = false;

const isAnalyticsEvent = (value: unknown): value is AnalyticsEvent => {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Record<string, unknown>;

  return (
    typeof event.action === 'string' &&
    validActions.has(event.action) &&
    (event.userId === undefined || typeof event.userId === 'string') &&
    (event.productId === undefined || typeof event.productId === 'string') &&
    (event.shopId === undefined || typeof event.shopId === 'string') &&
    (event.country === undefined || typeof event.country === 'string') &&
    (event.city === undefined || typeof event.city === 'string') &&
    (event.device === undefined || typeof event.device === 'string')
  );
};

const processQueue = async () => {
  if (eventQueue.length === 0 || isProcessingQueue) return;

  isProcessingQueue = true;
  const events = [...eventQueue];
  eventQueue.length = 0;

  try {
    for (const event of events) {
      try {
        await processAnalyticsEvent(event);
      } catch (error) {
        console.error('Error processing analytics event:', error);
      }
    }
  } finally {
    isProcessingQueue = false;
  }
};

setInterval(() => {
  void processQueue();
}, 3000);

// kafka consumer for user events
export const consumeKafkaMessages = async () => {
  // connect to the kafka broker
  await consumer.connect();
  await consumer.subscribe({ topic: 'users-events', fromBeginning: false });

  await consumer.run({
    eachMessage: async ({ message }) => {
      if (!message.value) return;
      try {
        const event: unknown = JSON.parse(message.value.toString());
        if (!isAnalyticsEvent(event)) {
          console.error('Ignoring invalid analytics event:', event);
          return;
        }
        eventQueue.push(event);
      } catch (error) {
        console.error('Failed to parse analytics event:', error);
      }
    },
  });
};

consumeKafkaMessages().catch(console.error);
