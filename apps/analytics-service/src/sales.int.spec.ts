import { randomUUID } from 'node:crypto';
import { ObjectId, type MongoClient, type Db } from 'mongodb';
import {
  connectMongo,
  migrate,
  mongoUrl,
  startMongo,
  type StartedMongoDBContainer,
} from '@packages/testing/containers';
import { envelope, type EventEnvelope } from '@packages/libs/events';
import type { Tx } from '@packages/libs/prisma/transaction';

// Per-shop daily stats and activity analytics against a real MongoDB,
// with every event delivered twice: the counters must still be exact.

// What a handler is told about the event it applies.
const causeOf = (event: {
  id: string;
  type: string;
  data: { orderId: string };
}) => ({
  eventId: event.id,
  type: event.type,
  orderId: event.data.orderId,
});

let mongo: StartedMongoDBContainer;
let client: MongoClient;
let db: Db;
let processOnce: typeof import('@packages/libs/kafka/dedupe').processOnce;
let sales: typeof import('./sales');
let activity: typeof import('./activity');
let prisma: typeof import('@packages/libs/prisma').default;

beforeAll(async () => {
  mongo = await startMongo();
  process.env.DATABASE_URL = mongoUrl(mongo, 'eshop_analytics_test');
  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);
  ({ processOnce } = await import('@packages/libs/kafka/dedupe'));
  sales = await import('./sales');
  activity = await import('./activity');
  prisma = (await import('@packages/libs/prisma')).default;
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  await client?.close();
  await mongo?.stop();
});

// Delivers an event three times, two of them at once.
const deliverRepeatedly = async (
  event: EventEnvelope,
  apply: (tx: Tx) => Promise<void>
) => {
  await Promise.all([
    processOnce('analytics', event.id, apply),
    processOnce('analytics', event.id, apply),
  ]);
  await processOnce('analytics', event.id, apply);
};

const statsOf = (shopId: string, day: string) =>
  db
    .collection('shop_daily_stats')
    .findOne({ shopId: new ObjectId(shopId), day });

describe('shop daily stats', () => {
  const shopA = new ObjectId().toString();
  const shopB = new ObjectId().toString();
  const productA = new ObjectId().toString();
  const productB = new ObjectId().toString();
  const lines = [
    {
      productId: productA,
      shopId: shopA,
      title: 'Test product',
      category: 'Fashion',
      quantity: 2,
      totalCents: 2000,
    },
    {
      productId: productB,
      shopId: shopB,
      title: 'Test toy',
      category: 'Toys',
      quantity: 1,
      totalCents: 1500,
    },
  ];
  const shopOrders = [
    { shopOrderId: new ObjectId().toString(), shopId: shopA, totalCents: 2000 },
    { shopOrderId: new ObjectId().toString(), shopId: shopB, totalCents: 1500 },
  ];

  it('counts placed, paid and cancelled orders per shop and day, once per event', async () => {
    const orderId = randomUUID();
    const placed = {
      ...envelope('OrderPlaced', {
        orderId,
        userId: 'u',
        totalCents: 3500,
        currency: 'usd',
        expiresAt: '',
        shopOrders,
        lines,
      }),
      occurredAt: '2026-12-10T23:59:00.000Z',
    };
    const paid = envelope('OrderPaid', {
      orderId,
      userId: 'u',
      totalCents: 3500,
      currency: 'usd',
      paidAt: '2026-12-11T00:01:00.000Z',
      shopOrders,
      lines,
    });

    await deliverRepeatedly(placed, (tx) =>
      sales.onOrderPlaced(tx, placed.data, placed.occurredAt, causeOf(placed))
    );
    await deliverRepeatedly(paid, (tx) =>
      sales.onOrderPaid(tx, paid.data, causeOf(paid))
    );

    // Placed late on the 10th, paid early on the 11th (UTC).
    expect(await statsOf(shopA, '2026-12-10')).toMatchObject({
      ordersPlaced: 1,
      unitsOrdered: 2,
      grossCents: 2000,
    });
    expect(await statsOf(shopB, '2026-12-10')).toMatchObject({
      ordersPlaced: 1,
      unitsOrdered: 1,
      grossCents: 1500,
    });
    expect(await statsOf(shopA, '2026-12-11')).toMatchObject({
      ordersPaid: 1,
      revenueCents: 2000,
    });
    expect(await statsOf(shopB, '2026-12-11')).toMatchObject({
      ordersPaid: 1,
      revenueCents: 1500,
    });
    expect(
      await db
        .collection('productAnalytics')
        .findOne({ productId: new ObjectId(productA) })
    ).toMatchObject({ purchases: 2 });

    // Each change announced the shop's new totals once (not once per
    // delivery), in the same transaction.
    const updates = await db
      .collection('outbox_events')
      .find({ type: 'ShopStatsUpdated', 'payload.data.cause.orderId': orderId })
      .toArray();
    expect(updates).toHaveLength(4);
    expect(
      updates.find(
        (u) => u.key === shopA && u.payload.data.cause.type === 'OrderPaid'
      )?.payload.data
    ).toMatchObject({
      shopId: shopA,
      day: '2026-12-11',
      ordersPaid: 1,
      revenueCents: 2000,
    });
    expect(updates.every((u) => u.topic === 'analytics-events')).toBe(true);

    const cancelled = {
      ...envelope('OrderCancelled', {
        orderId: randomUUID(),
        userId: 'u',
        reason: 'payment timeout',
        by: 'system',
        lines,
      }),
      occurredAt: '2026-12-11T10:00:00.000Z',
    };
    await deliverRepeatedly(cancelled, (tx) =>
      sales.onOrderCancelled(
        tx,
        cancelled.data,
        cancelled.occurredAt,
        causeOf(cancelled)
      )
    );
    expect(await statsOf(shopA, '2026-12-11')).toMatchObject({
      ordersCancelled: 1,
    });
  });

  it('keeps exact totals when many orders for one shop are applied at once', async () => {
    const shop = new ObjectId().toString();
    const events = Array.from({ length: 30 }, () =>
      envelope('OrderPlaced', {
        orderId: randomUUID(),
        userId: 'u',
        totalCents: 100,
        currency: 'usd',
        expiresAt: '',
        shopOrders: [
          { shopOrderId: randomUUID(), shopId: shop, totalCents: 100 },
        ],
        lines: [
          {
            productId: productA,
            shopId: shop,
            title: 'Test product',
            category: 'Fashion',
            quantity: 1,
            totalCents: 100,
          },
        ],
      })
    );
    // Several consumers at once: the first inserts of the day's row race,
    // and the losers must retry rather than be skipped.
    const day = sales.utcDay(events[0].occurredAt);
    const applyWithRetry = async (event: (typeof events)[number]) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await processOnce('analytics', event.id, (tx) =>
            sales.onOrderPlaced(
              tx,
              event.data,
              event.occurredAt,
              causeOf(event)
            )
          );
        } catch (error) {
          if (attempt >= 5) throw error;
        }
      }
    };
    await Promise.all(events.map(applyWithRetry));

    expect(await statsOf(shop, day)).toMatchObject({
      ordersPlaced: 30,
      unitsOrdered: 30,
      grossCents: 3000,
    });
  });
});

describe('activity analytics', () => {
  it('counts a view and a cart add once each, and a removal undoes the add', async () => {
    const userId = new ObjectId().toString();
    const productId = new ObjectId().toString();
    const send = (
      action: 'product_view' | 'add_to_cart' | 'remove_from_cart'
    ) => {
      const event = envelope('UserActivity', {
        action,
        userId,
        productId,
        country: 'US',
      });
      return deliverRepeatedly(event, (tx) =>
        activity.recordActivity(tx, event.data)
      );
    };

    await send('product_view');
    await send('add_to_cart');
    expect(
      await db
        .collection('productAnalytics')
        .findOne({ productId: new ObjectId(productId) })
    ).toMatchObject({ views: 1, cartAdds: 1 });

    await send('remove_from_cart');
    expect(
      await db
        .collection('productAnalytics')
        .findOne({ productId: new ObjectId(productId) })
    ).toMatchObject({ views: 1, cartAdds: 0 });
    const user = await db
      .collection('userAnalytics')
      .findOne({ userId: new ObjectId(userId) });
    expect(user?.actions.map((a: { action: string }) => a.action)).toEqual([
      'product_view',
    ]);
  });
});
