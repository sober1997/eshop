import {
  envelope,
  topics,
  type OrderEventType,
  type OrderLine,
} from '@packages/libs/events';
import { outboxRecord } from '@packages/libs/kafka/outbox';

export const SOURCE = 'order-service';

// An order event as an outbox row, keyed by order id so each order's
// events stay in order on one partition. Write it in the same transaction
// as the change it announces.
export const orderEvent = <T>(
  orderId: string,
  type: OrderEventType,
  data: T
) => outboxRecord(SOURCE, topics.orders, orderId, envelope(type, data));

type ShopOrderItems = {
  shopId: string;
  items: {
    productId: string;
    title: string;
    category: string;
    quantity: number;
    totalCents: number;
  }[];
};

// The lines of an order as events carry them: enough for consumers (stock,
// sales stats, emails) to act without reading order-service's collections.
export const orderLines = (shopOrders: ShopOrderItems[]): OrderLine[] =>
  shopOrders.flatMap((s) =>
    s.items.map((i) => ({
      productId: i.productId,
      shopId: s.shopId,
      title: i.title,
      category: i.category,
      quantity: i.quantity,
      totalCents: i.totalCents,
    }))
  );
