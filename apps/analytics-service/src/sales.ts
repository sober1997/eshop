import type {
  OrderCancelled,
  OrderLine,
  OrderPaid,
  OrderPlaced,
} from '@packages/libs/events';
import type { Tx } from '@packages/libs/prisma/transaction';

// Per-shop daily sales from order events. Each handler runs inside
// processOnce, so a redelivered event changes nothing, and the counters
// are $inc updates, so events of different orders can be applied in any
// order and by several consumers at once.

// UTC calendar day of an ISO timestamp, the bucket a sale is counted in.
export const utcDay = (iso: string) => new Date(iso).toISOString().slice(0, 10);

// Units ordered per shop, from an order's lines.
export const unitsByShop = (lines: OrderLine[]) => {
  const units = new Map<string, number>();
  for (const line of lines)
    units.set(line.shopId, (units.get(line.shopId) ?? 0) + line.quantity);
  return units;
};

type Counters = {
  ordersPlaced?: number;
  unitsOrdered?: number;
  grossCents?: number;
  ordersPaid?: number;
  revenueCents?: number;
  ordersCancelled?: number;
};

const bump = (tx: Tx, shopId: string, day: string, counters: Counters) =>
  tx.shop_daily_stats.upsert({
    where: { shopId_day: { shopId, day } },
    create: { shopId, day, ...counters },
    update: Object.fromEntries(
      Object.entries(counters).map(([k, v]) => [k, { increment: v }])
    ),
  });

export const onOrderPlaced = async (
  tx: Tx,
  data: OrderPlaced,
  occurredAt: string
) => {
  const day = utcDay(occurredAt);
  const units = unitsByShop(data.lines);
  for (const shopOrder of data.shopOrders) {
    await bump(tx, shopOrder.shopId, day, {
      ordersPlaced: 1,
      unitsOrdered: units.get(shopOrder.shopId) ?? 0,
      grossCents: shopOrder.totalCents,
    });
  }
};

export const onOrderPaid = async (tx: Tx, data: OrderPaid) => {
  const day = utcDay(data.paidAt);
  for (const shopOrder of data.shopOrders) {
    await bump(tx, shopOrder.shopId, day, {
      ordersPaid: 1,
      revenueCents: shopOrder.totalCents,
    });
  }
  for (const line of data.lines) {
    await tx.productAnalytics.upsert({
      where: { productId: line.productId },
      create: {
        productId: line.productId,
        shopId: line.shopId,
        purchases: line.quantity,
      },
      update: { purchases: { increment: line.quantity } },
    });
  }
};

export const onOrderCancelled = async (
  tx: Tx,
  data: OrderCancelled,
  occurredAt: string
) => {
  const day = utcDay(occurredAt);
  for (const shopId of unitsByShop(data.lines).keys()) {
    await bump(tx, shopId, day, { ordersCancelled: 1 });
  }
};
