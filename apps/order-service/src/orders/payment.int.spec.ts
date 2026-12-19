import { ObjectId, type Db, type MongoClient } from 'mongodb';
import {
  connectMongo,
  migrate,
  mongoUrl,
  startMongo,
  type StartedMongoDBContainer,
} from '@packages/testing/containers';
import * as fixtures from '@packages/testing/fixtures';
import type { PaymentSucceeded } from '@packages/libs/events';

// Applying a confirmed payment to an order, against a real replica set.

let mongo: StartedMongoDBContainer;
let client: MongoClient;
let db: Db;
let applyPayment: typeof import('./lifecycle.service').applyPayment;
let prisma: typeof import('@packages/libs/prisma').default;

beforeAll(async () => {
  mongo = await startMongo();
  process.env.DATABASE_URL = mongoUrl(mongo, 'eshop_test');
  process.env.LOG_LEVEL = 'silent';
  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);
  ({ applyPayment } = await import('./lifecycle.service'));
  prisma = (await import('@packages/libs/prisma')).default;
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  await client?.close();
  await mongo?.stop();
});

const newOrder = async (status = 'PENDING') => {
  const [userId] = await fixtures.createCustomers(db, 1);
  const shops = [
    { shopId: await fixtures.createShop(db), totalCents: 1_500 },
    { shopId: await fixtures.createShop(db), totalCents: 2_500 },
  ];
  return {
    userId,
    ...(await fixtures.createOrder(db, { userId, shops, status })),
  };
};

const succeeded = (
  order: { orderId: string; userId: string; totalCents: number },
  amountCents = order.totalCents
): PaymentSucceeded => ({
  orderId: order.orderId,
  userId: order.userId,
  paymentIntentId: `pi_${order.orderId}`,
  chargeId: `ch_${order.orderId}`,
  amountCents,
  currency: 'usd',
  paidAt: new Date().toISOString(),
});

const events = (orderId: string, type: string) =>
  db
    .collection('outbox_events')
    .find({ key: orderId, type, source: 'order-service' })
    .toArray();
const statusOf = async (orderId: string) => ({
  order: (await db.collection('orders').findOne({ _id: new ObjectId(orderId) }))
    ?.status,
  shops: (
    await db
      .collection('shop_orders')
      .find({ orderId: new ObjectId(orderId) })
      .toArray()
  ).map((s) => s.status),
});

describe('applyPayment', () => {
  it('marks the order and its shop orders PAID and announces it once', async () => {
    const order = await newOrder();
    const eventId = new ObjectId().toString();

    expect(await applyPayment(eventId, succeeded(order))).toBe(true);
    // Redelivery of the same event: no-op.
    expect(await applyPayment(eventId, succeeded(order))).toBe(false);

    expect(await statusOf(order.orderId)).toEqual({
      order: 'PAID',
      shops: ['PAID', 'PAID'],
    });
    const paid = await events(order.orderId, 'OrderPaid');
    expect(paid).toHaveLength(1);
    expect(paid[0].payload.data).toMatchObject({
      orderId: order.orderId,
      totalCents: 4_000,
      shopOrders: order.shopOrders,
    });
  });

  it('asks for a refund when the order was cancelled before the payment landed', async () => {
    const order = await newOrder('CANCELLED');
    await applyPayment(new ObjectId().toString(), succeeded(order));

    expect((await statusOf(order.orderId)).order).toBe('CANCELLED');
    expect(await events(order.orderId, 'OrderPaid')).toHaveLength(0);
    const rejected = await events(order.orderId, 'OrderPaymentRejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0].payload.data).toMatchObject({
      paymentIntentId: `pi_${order.orderId}`,
      orderStatus: 'CANCELLED',
    });
  });

  it('refuses a payment whose amount does not match the order', async () => {
    const order = await newOrder();
    await applyPayment(new ObjectId().toString(), succeeded(order, 1));

    expect((await statusOf(order.orderId)).order).toBe('PENDING');
    expect(await events(order.orderId, 'OrderPaymentRejected')).toHaveLength(1);
  });

  it('applies one of two racing deliveries of different events', async () => {
    const order = await newOrder();
    await Promise.all([
      applyPayment(new ObjectId().toString(), succeeded(order)),
      applyPayment(new ObjectId().toString(), succeeded(order)),
    ]);
    expect(await events(order.orderId, 'OrderPaid')).toHaveLength(1);
    expect(await events(order.orderId, 'OrderPaymentRejected')).toHaveLength(0);
  });
});
