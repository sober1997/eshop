import {
  envelope,
  topics,
  type OrderCancelled,
  type OrderLine,
  type OrderPaid,
  type OrderPlaced,
  type ShopStatsUpdated,
} from '@packages/libs/events';
import { outboxRecord } from '@packages/libs/kafka/outbox';
import type { Tx } from '@packages/libs/prisma/transaction';

// Per-shop daily sales from order events. Each handler runs inside
// processOnce, so a redelivered event changes nothing, and the counters
// are $inc updates, so events of different orders can be applied in any
// order and by several consumers at once.
//
// Each change also writes ShopStatsUpdated (the shop's new totals for the
// day) to the outbox in the same transaction, so the live dashboard is
// pushed exactly the numbers stored here, never a value read before the
// update committed.

export const SOURCE = 'analytics-service';

// The order event being applied, carried into ShopStatsUpdated.
export type Cause = ShopStatsUpdated['cause'];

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

const bump = async (
  tx: Tx,
  shopId: string,
  day: string,
  counters: Counters,
  cause: Cause
) => {
  const row = await tx.shop_daily_stats.upsert({
    where: { shopId_day: { shopId, day } },
    create: { shopId, day, ...counters },
    update: Object.fromEntries(
      Object.entries(counters).map(([k, v]) => [k, { increment: v }])
    ),
  });
  const update: ShopStatsUpdated = {
    shopId,
    day,
    // Plain numbers in the event, however the counters are stored.
    ordersPlaced: Number(row.ordersPlaced),
    unitsOrdered: Number(row.unitsOrdered),
    grossCents: Number(row.grossCents),
    ordersPaid: Number(row.ordersPaid),
    revenueCents: Number(row.revenueCents),
    ordersCancelled: Number(row.ordersCancelled),
    cause,
  };
  await tx.outbox_events.create({
    data: outboxRecord(
      SOURCE,
      topics.analytics,
      shopId,
      envelope('ShopStatsUpdated', update)
    ),
  });
};

export const onOrderPlaced = async (
  tx: Tx,
  data: OrderPlaced,
  occurredAt: string,
  cause: Cause
) => {
  const day = utcDay(occurredAt);
  const units = unitsByShop(data.lines);
  for (const shopOrder of data.shopOrders) {
    await bump(
      tx,
      shopOrder.shopId,
      day,
      {
        ordersPlaced: 1,
        unitsOrdered: units.get(shopOrder.shopId) ?? 0,
        grossCents: shopOrder.totalCents,
      },
      cause
    );
  }
};

export const onOrderPaid = async (tx: Tx, data: OrderPaid, cause: Cause) => {
  const day = utcDay(data.paidAt);
  for (const shopOrder of data.shopOrders) {
    await bump(
      tx,
      shopOrder.shopId,
      day,
      {
        ordersPaid: 1,
        revenueCents: shopOrder.totalCents,
      },
      cause
    );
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
  occurredAt: string,
  cause: Cause
) => {
  const day = utcDay(occurredAt);
  for (const shopId of unitsByShop(data.lines).keys()) {
    await bump(tx, shopId, day, { ordersCancelled: 1 }, cause);
  }
};
