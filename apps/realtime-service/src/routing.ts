import type {
  EventEnvelope,
  OrderCancelled,
  OrderPaid,
  OrderPlaced,
  PaymentFailed,
  ShopOrderStatusChanged,
  ShopStatsUpdated,
} from '@packages/libs/events';

// Who sees what. Each signed-in socket joins exactly the rooms its role
// allows, at connection time:
//   customer -> user:<userId>   their own orders
//   seller   -> shop:<shopId>   their shop's orders and live sales stats
//   admin    -> admins          every order's status
// Events are routed to rooms, never to sockets, so this file is the whole
// access rule for pushed data.
export const rooms = {
  user: (userId: string) => `user:${userId}`,
  shop: (shopId: string) => `shop:${shopId}`,
  admins: 'admins',
} as const;

// Messages sent to browsers.
export type OrderUpdate = {
  orderId: string;
  status: string;
  // Set when one vendor's part changed (shipped, delivered).
  shopOrderId?: string;
  at: string;
};
export type ShopOrderActivity = {
  kind: 'placed' | 'paid' | 'cancelled' | 'status';
  orderId: string;
  shopOrderId?: string;
  totalCents?: number;
  status?: string;
  at: string;
};
export type ShopStats = Omit<ShopStatsUpdated, 'shopId' | 'cause'>;

export type Emit =
  | { room: string; name: 'order:updated'; payload: OrderUpdate }
  | {
      room: string;
      name: 'payment:failed';
      payload: { orderId: string; reason: string };
    }
  | { room: string; name: 'shop:order'; payload: ShopOrderActivity }
  | { room: string; name: 'shop:stats'; payload: ShopStats };

const toCustomerAndAdmins = (userId: string, payload: OrderUpdate): Emit[] => [
  { room: rooms.user(userId), name: 'order:updated', payload },
  { room: rooms.admins, name: 'order:updated', payload },
];

// The messages one event produces. Unknown event types produce none.
export const route = (event: EventEnvelope): Emit[] => {
  const at = event.occurredAt;
  switch (event.type) {
    case 'OrderPlaced': {
      const e = event.data as OrderPlaced;
      return [
        ...toCustomerAndAdmins(e.userId, {
          orderId: e.orderId,
          status: 'PENDING',
          at,
        }),
        ...e.shopOrders.map(
          (s): Emit => ({
            room: rooms.shop(s.shopId),
            name: 'shop:order',
            payload: {
              kind: 'placed',
              orderId: e.orderId,
              shopOrderId: s.shopOrderId,
              totalCents: s.totalCents,
              at,
            },
          })
        ),
      ];
    }
    case 'OrderPaid': {
      const e = event.data as OrderPaid;
      return [
        ...toCustomerAndAdmins(e.userId, {
          orderId: e.orderId,
          status: 'PAID',
          at,
        }),
        ...e.shopOrders.map(
          (s): Emit => ({
            room: rooms.shop(s.shopId),
            name: 'shop:order',
            payload: {
              kind: 'paid',
              orderId: e.orderId,
              shopOrderId: s.shopOrderId,
              totalCents: s.totalCents,
              at,
            },
          })
        ),
      ];
    }
    case 'OrderCancelled': {
      const e = event.data as OrderCancelled;
      const shops = [...new Set(e.lines.map((l) => l.shopId))];
      return [
        ...toCustomerAndAdmins(e.userId, {
          orderId: e.orderId,
          status: 'CANCELLED',
          at,
        }),
        ...shops.map(
          (shopId): Emit => ({
            room: rooms.shop(shopId),
            name: 'shop:order',
            payload: { kind: 'cancelled', orderId: e.orderId, at },
          })
        ),
      ];
    }
    case 'ShopOrderStatusChanged': {
      const e = event.data as ShopOrderStatusChanged;
      return [
        ...toCustomerAndAdmins(e.userId, {
          orderId: e.orderId,
          shopOrderId: e.shopOrderId,
          status: e.to,
          at,
        }),
        {
          room: rooms.shop(e.shopId),
          name: 'shop:order',
          payload: {
            kind: 'status',
            orderId: e.orderId,
            shopOrderId: e.shopOrderId,
            status: e.to,
            at,
          },
        },
      ];
    }
    case 'PaymentFailed': {
      const e = event.data as PaymentFailed;
      return [
        {
          room: rooms.user(e.userId),
          name: 'payment:failed',
          payload: { orderId: e.orderId, reason: e.reason },
        },
      ];
    }
    case 'ShopStatsUpdated': {
      const {
        shopId,
        cause: _cause,
        ...stats
      } = event.data as ShopStatsUpdated;
      return [{ room: rooms.shop(shopId), name: 'shop:stats', payload: stats }];
    }
    default:
      return [];
  }
};
