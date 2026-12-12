import { envelope, topics, type OrderEventType } from '@packages/libs/events';
import { outboxRecord } from '@packages/libs/kafka/outbox';

export const SOURCE = 'order-service';

// An order event as an outbox row, keyed by order id so each order's
// events stay in order on one partition. Write it in the same transaction
// as the change it announces.
export const orderEvent = <T>(orderId: string, type: OrderEventType, data: T) =>
  outboxRecord(SOURCE, topics.orders, orderId, envelope(type, data));
