// Order lifecycle:
//
//   PENDING ──paid──▶ PAID ──▶ SHIPPED ──▶ DELIVERED
//      │                │
//      └──▶ CANCELLED ◀─┘   (timeout or customer before payment;
//                            after payment only with a refund)
//
// Each shop order moves on its own (vendors ship separately). The parent
// order shows the overall state: it is SHIPPED once every live shop order
// has shipped and DELIVERED once every one is delivered.

export const orderStatuses = [
  'PENDING',
  'PAID',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

const transitions: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ['PAID', 'CANCELLED'],
  PAID: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const canTransition = (from: OrderStatus, to: OrderStatus) =>
  transitions[from].includes(to);

// The statuses an order may be in for it to move to `to`; used as the
// condition of the update, so two concurrent changes cannot both apply.
export const sourcesOf = (to: OrderStatus): OrderStatus[] =>
  orderStatuses.filter((from) => canTransition(from, to));

// The parent order's status after its shop orders changed.
export const rollUp = (
  current: OrderStatus,
  shopStatuses: OrderStatus[]
): OrderStatus => {
  const live = shopStatuses.filter((s) => s !== 'CANCELLED');
  if (live.length === 0) return 'CANCELLED';
  if (live.every((s) => s === 'DELIVERED')) return 'DELIVERED';
  if (live.every((s) => s === 'SHIPPED' || s === 'DELIVERED')) return 'SHIPPED';
  return current;
};
