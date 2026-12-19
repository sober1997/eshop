import { ObjectId, type MongoClient, type Db } from 'mongodb';
import request from 'supertest';
import {
  connectMongo,
  migrate,
  mongoUrl,
  startMongo,
  startRedis,
  type StartedMongoDBContainer,
  type StartedRedisContainer,
} from '@packages/testing/containers';
import * as fixtures from '@packages/testing/fixtures';

// Checkout against a real MongoDB replica set (transactions need one) and
// a real Redis. The point is behaviour no mock can show: concurrent
// checkouts racing for the same stock.

let mongo: StartedMongoDBContainer;
let redisContainer: StartedRedisContainer;
let client: MongoClient;
let db: Db;

// Loaded after the containers start: they read their URLs at import.
let placeOrder: typeof import('./checkout.service').placeOrder;
let cancelOrder: typeof import('./lifecycle.service').cancelOrder;
let cartStore: typeof import('../cart/cart.service').cartStore;
let prisma: typeof import('@packages/libs/prisma').default;
let redis: typeof import('@packages/libs/redis').default;

const address = {
  name: 'Ada',
  line1: '1 Main St',
  city: 'Springfield',
  postalCode: '12345',
  country: 'US',
};
const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  [mongo, redisContainer] = await Promise.all([startMongo(), startRedis()]);
  process.env.DATABASE_URL = mongoUrl(mongo, 'eshop_test');
  process.env.REDIS_DATABASE_URI = redisContainer.getConnectionUrl();
  process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-at-least-32-characters';
  process.env.REFRESH_TOKEN_SECRET =
    'test-refresh-secret-at-least-32-characters';
  process.env.LOG_LEVEL = 'silent';

  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);

  ({ placeOrder } = await import('./checkout.service'));
  ({ cancelOrder } = await import('./lifecycle.service'));
  ({ cartStore } = await import('../cart/cart.service'));
  prisma = (await import('@packages/libs/prisma')).default;
  redis = (await import('@packages/libs/redis')).default;
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  redis?.disconnect();
  await client?.close();
  await Promise.all([mongo?.stop(), redisContainer?.stop()]);
});

const createShop = () => fixtures.createShop(db);
const createProduct = (
  shopId: Parameters<typeof fixtures.createProduct>[1],
  stock: number,
  price?: number
) => fixtures.createProduct(db, shopId, stock, price);
const createCustomers = (count: number) => fixtures.createCustomers(db, count);
const stockOf = (productId: string) => fixtures.stockOf(db, productId);

const checkout = (userId: string, key = `key-${userId}`) =>
  placeOrder({
    userId,
    idempotencyKey: key,
    shippingAddress: address,
    paymentTimeoutMs: HOUR,
  });

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === 'rejected'
    ? (result.reason as { code?: string }).code
    : 'OK';

describe('concurrent checkout', () => {
  it('sells exactly the stock when 50 customers race for 10 units', async () => {
    const shopId = await createShop();
    const productId = await createProduct(shopId, 10);
    const customers = await createCustomers(50);
    for (const userId of customers)
      await cartStore.set(userId, { productId, quantity: 1 });

    const results = await Promise.allSettled(
      customers.map((userId) => checkout(userId))
    );

    const codes = results.map(codeOf);
    // Every failure is a clean "out of stock", never an error or a
    // write conflict that ran out of retries.
    expect(
      codes.filter(
        (c) => c !== 'OK' && c !== 'INSUFFICIENT_STOCK' && c !== 'CART_INVALID'
      )
    ).toEqual([]);
    expect(codes.filter((c) => c === 'OK')).toHaveLength(10);
    expect(await stockOf(productId)).toBe(0);
    expect(
      await db
        .collection('orders')
        .countDocuments({
          userId: { $in: customers.map((id) => new ObjectId(id)) },
        })
    ).toBe(10);
    expect(
      await db
        .collection('outbox_events')
        .countDocuments({
          type: 'OrderPlaced',
          'payload.data.lines.productId': productId,
        })
    ).toBe(10);
  });

  it('rolls back every decrement of an order that cannot be completed', async () => {
    // Each customer buys one A and one B; only one B exists. The losers'
    // A decrements must be undone with their transactions.
    const shopId = await createShop();
    const a = await createProduct(shopId, 5);
    const b = await createProduct(shopId, 1);
    const customers = await createCustomers(5);
    for (const userId of customers) {
      await cartStore.set(userId, { productId: a, quantity: 1 });
      await cartStore.set(userId, { productId: b, quantity: 1 });
    }

    const results = await Promise.allSettled(
      customers.map((userId) => checkout(userId))
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await stockOf(a)).toBe(4);
    expect(await stockOf(b)).toBe(0);
  });

  it('creates one order for concurrent retries with the same key', async () => {
    const shopId = await createShop();
    const productId = await createProduct(shopId, 100);
    const [userId] = await createCustomers(1);
    await cartStore.set(userId, { productId, quantity: 2 });

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => checkout(userId, 'same-key-123'))
    );

    const ids = new Set(
      results.flatMap((r) =>
        r.status === 'fulfilled' ? [r.value.order.id] : []
      )
    );
    expect(ids.size).toBe(1);
    expect(
      await db
        .collection('orders')
        .countDocuments({ userId: new ObjectId(userId) })
    ).toBe(1);
    expect(await stockOf(productId)).toBe(98);
  });

  it('releases stock exactly once when cancellations race', async () => {
    const shopId = await createShop();
    const productId = await createProduct(shopId, 3);
    const [userId] = await createCustomers(1);
    await cartStore.set(userId, { productId, quantity: 3 });
    const { order } = await checkout(userId);
    expect(await stockOf(productId)).toBe(0);

    await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        cancelOrder(order.id, { role: 'system' }, 'test')
      )
    );

    expect(await stockOf(productId)).toBe(3);
    expect(
      await db
        .collection('outbox_events')
        .countDocuments({ type: 'OrderCancelled', key: order.id })
    ).toBe(1);
  });
});

describe('POST /api/v1/orders', () => {
  it('places an order over HTTP and replays it for a retry', async () => {
    const { createOrderApp } = await import('../app');
    const { signAccessToken, newSessionId } = await import(
      '@packages/libs/auth/tokens'
    );
    const { app } = createOrderApp({ corsOrigins: [], paymentTimeoutMs: HOUR });

    const shopId = await createShop();
    const productId = await createProduct(shopId, 5, 19.99);
    const [userId] = await createCustomers(1);
    const token = signAccessToken({
      sub: userId,
      role: 'customer',
      sid: newSessionId(),
    });
    const auth = { Authorization: `Bearer ${token}` };

    await request(app)
      .put(`/api/v1/cart/items/${productId}`)
      .set(auth)
      .send({ quantity: 2 })
      .expect(200);
    const send = () =>
      request(app)
        .post('/api/v1/orders')
        .set(auth)
        .set('Idempotency-Key', 'http-checkout-1')
        .send({ shippingAddress: address });

    const first = await send();
    const retry = await send();

    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      status: 'PENDING',
      totalCents: 3998,
      itemCount: 2,
    });
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.data.id).toBe(first.body.data.id);
    expect(await stockOf(productId)).toBe(3);
  });
});
