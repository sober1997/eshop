import { randomUUID } from 'node:crypto';

// Kafka topics and the envelope every event uses. Order events are written
// to the outbox and published by the relay with `key` as the message key,
// so all events of one order land on one partition, in order.

export const topics = {
  // Order lifecycle, keyed by order id. Producer: order-service (outbox).
  orders: 'order-events',
  // Stock alerts, keyed by product id. Producer: product-service.
  inventory: 'inventory-events',
  // Storefront behaviour (views, cart adds), keyed by user id so one
  // user's events are consumed in order. Producer: user-ui.
  userActivity: 'users-events',
} as const;

export type Topic = (typeof topics)[keyof typeof topics];

// A message that keeps failing is moved here so it stops blocking its
// partition; it can be inspected and replayed later.
export const deadLetterTopic = (topic: string) => `${topic}.dlq`;

export type EventType =
  | 'OrderPlaced'
  | 'OrderPaid'
  | 'OrderCancelled'
  | 'ShopOrderStatusChanged'
  | 'LowStock'
  | 'UserActivity';

export type OrderEventType = Extract<
  EventType,
  'OrderPlaced' | 'OrderPaid' | 'OrderCancelled' | 'ShopOrderStatusChanged'
>;

export type EventEnvelope<T = unknown> = {
  // Unique per event: consumers record it to process each event once.
  id: string;
  type: EventType;
  version: 1;
  occurredAt: string;
  data: T;
};

export const envelope = <T>(type: EventType, data: T): EventEnvelope<T> => ({
  id: randomUUID(),
  type,
  version: 1,
  occurredAt: new Date().toISOString(),
  data,
});

export const isEnvelope = (value: unknown): value is EventEnvelope => {
  const e = value as Partial<EventEnvelope> | null;
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof e.id === 'string' &&
    typeof e.type === 'string' &&
    e.version === 1 &&
    typeof e.occurredAt === 'string' &&
    typeof e.data === 'object' &&
    e.data !== null
  );
};

// Payloads -----------------------------------------------------------------

export type OrderLine = {
  productId: string;
  shopId: string;
  // Added after version 1 was first published: events written before
  // then lack it, and consumers must cope (additive change, same version).
  title?: string;
  category: string;
  quantity: number;
  totalCents: number;
};

type ShopOrderTotal = {
  shopOrderId: string;
  shopId: string;
  totalCents: number;
};

export type OrderPlaced = {
  orderId: string;
  userId: string;
  totalCents: number;
  currency: string;
  expiresAt: string;
  shopOrders: ShopOrderTotal[];
  lines: OrderLine[];
};

export type OrderPaid = {
  orderId: string;
  userId: string;
  totalCents: number;
  currency: string;
  paidAt: string;
  shopOrders: ShopOrderTotal[];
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

export type LowStock = {
  productId: string;
  shopId: string;
  title: string;
  stock: number;
  threshold: number;
};

export const userActivityActions = [
  'shop_visit',
  'product_view',
  'add_to_cart',
  'remove_from_cart',
  'add_to_wishlist',
  'remove_from_wishlist',
  'purchase',
] as const;

export type UserActivity = {
  action: (typeof userActivityActions)[number];
  userId?: string;
  productId?: string;
  shopId?: string;
  country?: string;
  city?: string;
  device?: string;
};
