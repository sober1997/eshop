import { randomUUID } from 'node:crypto';

// Kafka topics and the envelope every event uses. Producers write events
// to the outbox; the relay publishes them with `key` as the message key,
// so all events of one order land on one partition, in order.

export const topics = {
  orders: 'order-events',
} as const;

export type OrderEventType =
  | 'OrderPlaced'
  | 'OrderPaid'
  | 'OrderCancelled'
  | 'ShopOrderStatusChanged';

export type EventEnvelope<T = unknown> = {
  // Unique per event: consumers record it to process each event once.
  id: string;
  type: OrderEventType;
  version: 1;
  occurredAt: string;
  data: T;
};

export const envelope = <T>(type: OrderEventType, data: T): EventEnvelope<T> => ({
  id: randomUUID(),
  type,
  version: 1,
  occurredAt: new Date().toISOString(),
  data,
});

// Payloads -----------------------------------------------------------------

export type OrderLine = {
  productId: string;
  shopId: string;
  category: string;
  quantity: number;
  totalCents: number;
};

export type OrderPlaced = {
  orderId: string;
  userId: string;
  totalCents: number;
  currency: string;
  expiresAt: string;
  shopOrders: { shopOrderId: string; shopId: string; totalCents: number }[];
  lines: OrderLine[];
};

export type OrderCancelled = {
  orderId: string;
  userId: string;
  reason: string;
  by: string;
  // Stock released back to these products.
  lines: OrderLine[];
};

export type ShopOrderStatusChanged = {
  orderId: string;
  shopOrderId: string;
  shopId: string;
  userId: string;
  from: string;
  to: string;
};
