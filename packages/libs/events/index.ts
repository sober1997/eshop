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
  // Payment outcomes, keyed by order id. Producer: payment-service
  // (outbox), from verified Stripe webhooks.
  payments: 'payment-events',
  // Derived analytics, keyed by shop id. Producer: analytics-service
  // (outbox). Feeds the vendors' live dashboards.
  analytics: 'analytics-events',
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
  | 'OrderPaymentRejected'
  | 'PaymentSucceeded'
  | 'PaymentFailed'
  | 'LowStock'
  | 'ShopStatsUpdated'
  | 'UserActivity';

export type OrderEventType = Extract<
  EventType,
  | 'OrderPlaced'
  | 'OrderPaid'
  | 'OrderCancelled'
  | 'ShopOrderStatusChanged'
  | 'OrderPaymentRejected'
>;

export type PaymentEventType = Extract<
  EventType,
  'PaymentSucceeded' | 'PaymentFailed'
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

// A payment succeeded for an order that can no longer be paid (it was
// cancelled, typically by the payment timeout, while the customer was
// paying). payment-service refunds it.
export type OrderPaymentRejected = {
  orderId: string;
  userId: string;
  paymentIntentId: string;
  amountCents: number;
  orderStatus: string;
};

export type PaymentSucceeded = {
  orderId: string;
  userId: string;
  paymentIntentId: string;
  // The charge the vendor transfers are funded from.
  chargeId: string;
  amountCents: number;
  currency: string;
  paidAt: string;
};

export type PaymentFailed = {
  orderId: string;
  userId: string;
  paymentIntentId: string;
  reason: string;
};

export type ShopOrderStatusChanged = {
  orderId: string;
  shopOrderId: string;
  shopId: string;
  userId: string;
  from: string;
  to: string;
};

// A shop's totals for one UTC day after an order event changed them.
export type ShopStatsUpdated = {
  shopId: string;
  day: string;
  ordersPlaced: number;
  unitsOrdered: number;
  grossCents: number;
  ordersPaid: number;
  revenueCents: number;
  ordersCancelled: number;
  // The order event that caused this update.
  cause: { eventId: string; type: string; orderId: string };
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
