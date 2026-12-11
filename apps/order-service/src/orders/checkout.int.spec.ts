import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as os from 'node:os';
import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import request from 'supertest';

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

const address = { name: 'Ada', line1: '1 Main St', city: 'Springfield', postalCode: '12345', country: 'US' };
const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  [mongo, redisContainer] = await Promise.all([
    new MongoDBContainer('mongo:8.0').start(),
    new RedisContainer('redis:7.4-alpine').start(),
  ]);
  process.env.DATABASE_URL = `${mongo.getConnectionString()}/eshop_test?directConnection=true`;
  process.env.REDIS_DATABASE_URI = redisContainer.getConnectionUrl();
  process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-at-least-32-characters';
  process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-at-least-32-characters';
  process.env.LOG_LEVEL = 'silent';

  // The driver loads `os` with a dynamic import(), which Jest's CommonJS
  // sandbox cannot run; without it the handshake has no metadata and
  // MongoDB 8 rejects the connection. Hand the module over directly.
  client = new MongoClient(process.env.DATABASE_URL, { runtimeAdapters: { os } });
  db = client.db();
  // The real migrations: validators and the unique idempotency index
  // are part of what is being tested.
  const dir = join(__dirname, '../../../../migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    await require(join(dir, file)).up(db);
  }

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

const createShop = async () => {
  const sellerId = new ObjectId();
  const shopId = new ObjectId();
  const now = new Date();
  await db.collection('sellers').insertOne({
    _id: sellerId, name: 'S', email: `${sellerId}@test`, phone_number: '1', country: 'US',
    password: '!', createdAt: now, updatedAt: now,
  });
  await db.collection('shops').insertOne({
    _id: shopId, name: 'Shop', category: 'Fashion', address: 'a', socialLinks: [], ratings: 0,
    sellerId, followerIds: [], createdAt: now, updatedAt: now,
  });
  return shopId;
};

const createProduct = async (shopId: ObjectId, stock: number, price = 25) => {
  const _id = new ObjectId();
  const now = new Date();
  await db.collection('products').insertOne({
    _id, title: `P ${_id}`, slug: `p-${_id}`, category: 'Fashion', subCategory: 'Clothing',
    short_description: 's', detailed_description: 'd', tags: [], colors: [], sizes: [],
    stock, sale_price: price, regular_price: price, ratings: 5, totalSales: 0,
    custom_properties: [], discount_codes: [], status: 'Active', isDeleted: false,
    shopId, createdAt: now, updatedAt: now,
  });
  return _id.toString();
};

const createCustomers = async (count: number) => {
  const now = new Date();
  const users = Array.from({ length: count }, (_, i) => ({
    _id: new ObjectId(), name: `C${i}`, email: `c${i}-${new ObjectId()}@test`, role: 'customer',
    following: [], createdAt: now, updatedAt: now,
  }));
  await db.collection('users').insertMany(users);
  return users.map((u) => u._id.toString());
};

const stockOf = async (productId: string) =>
  (await db.collection('products').findOne({ _id: new ObjectId(productId) }))?.stock;

const checkout = (userId: string, key = `key-${userId}`) =>
  placeOrder({ userId, idempotencyKey: key, shippingAddress: address, paymentTimeoutMs: HOUR });

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === 'rejected' ? (result.reason as { code?: string }).code : 'OK';

describe('concurrent checkout', () => {
  it('sells exactly the stock when 50 customers race for 10 units', async () => {
    const shopId = await createShop();
    const productId = await createProduct(shopId, 10);
    const customers = await createCustomers(50);
    for (const userId of customers) await cartStore.set(userId, { productId, quantity: 1 });

    const results = await Promise.allSettled(customers.map((userId) => checkout(userId)));

    const codes = results.map(codeOf);
    // Every failure is a clean "out of stock", never an error or a
    // write conflict that ran out of retries.
    expect(codes.filter((c) => c !== 'OK' && c !== 'INSUFFICIENT_STOCK' && c !== 'CART_INVALID')).toEqual([]);
    expect(codes.filter((c) => c === 'OK')).toHaveLength(10);
    expect(await stockOf(productId)).toBe(0);
    expect(await db.collection('orders').countDocuments({ 'userId': { $in: customers.map((id) => new ObjectId(id)) } })).toBe(10);
    expect(await db.collection('outbox_events').countDocuments({ type: 'OrderPlaced', 'payload.data.lines.productId': productId })).toBe(10);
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

    const results = await Promise.allSettled(customers.map((userId) => checkout(userId)));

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
      results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.order.id] : []))
    );
    expect(ids.size).toBe(1);
    expect(await db.collection('orders').countDocuments({ userId: new ObjectId(userId) })).toBe(1);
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
      Array.from({ length: 5 }, () => cancelOrder(order.id, { role: 'system' }, 'test'))
    );

    expect(await stockOf(productId)).toBe(3);
    expect(await db.collection('outbox_events').countDocuments({ type: 'OrderCancelled', key: order.id })).toBe(1);
  });
});

describe('POST /api/v1/orders', () => {
  it('places an order over HTTP and replays it for a retry', async () => {
    const { createOrderApp } = await import('../app');
    const { signAccessToken, newSessionId } = await import('@packages/libs/auth/tokens');
    const { app } = createOrderApp({ corsOrigins: [], paymentTimeoutMs: HOUR });

    const shopId = await createShop();
    const productId = await createProduct(shopId, 5, 19.99);
    const [userId] = await createCustomers(1);
    const token = signAccessToken({ sub: userId, role: 'customer', sid: newSessionId() });
    const auth = { Authorization: `Bearer ${token}` };

    await request(app).put(`/api/v1/cart/items/${productId}`).set(auth).send({ quantity: 2 }).expect(200);
    const send = () =>
      request(app)
        .post('/api/v1/orders')
        .set(auth)
        .set('Idempotency-Key', 'http-checkout-1')
        .send({ shippingAddress: address });

    const first = await send();
    const retry = await send();

    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ status: 'PENDING', totalCents: 3998, itemCount: 2 });
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.data.id).toBe(first.body.data.id);
    expect(await stockOf(productId)).toBe(3);
  });
});
