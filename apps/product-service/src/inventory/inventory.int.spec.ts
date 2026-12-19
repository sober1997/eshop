import { ObjectId, type MongoClient, type Db } from 'mongodb';
import pino from 'pino';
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
import {
  envelope,
  type EventEnvelope,
  type LowStock,
  type OrderLine,
} from '@packages/libs/events';
import type { EventHandler } from '@packages/libs/kafka';

// The catalog's reactions to order events, against real MongoDB and
// Redis; the Kafka producer is a recorder.

let mongo: StartedMongoDBContainer;
let redisContainer: StartedRedisContainer;
let client: MongoClient;
let db: Db;
let prisma: typeof import('@packages/libs/prisma').default;
let redis: typeof import('@packages/libs/redis').default;
let productCache: typeof import('../services/product-cache').productCache;
let handlers: Record<string, EventHandler>;

const sent: { topic: string; key: string; event: EventEnvelope<LowStock> }[] =
  [];
const ctx = {
  topic: 'order-events',
  partition: 0,
  offset: '0',
  key: undefined,
  logger: pino({ level: 'silent' }),
};

beforeAll(async () => {
  [mongo, redisContainer] = await Promise.all([startMongo(), startRedis()]);
  process.env.DATABASE_URL = mongoUrl(mongo, 'eshop_inventory_test');
  process.env.REDIS_DATABASE_URI = redisContainer.getConnectionUrl();
  process.env.LOG_LEVEL = 'silent';
  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);

  prisma = (await import('@packages/libs/prisma')).default;
  redis = (await import('@packages/libs/redis')).default;
  ({ productCache } = await import('../services/product-cache'));
  const { createInventoryHandlers } = await import('./inventory.handlers');
  handlers = createInventoryHandlers({
    redis,
    lowStockThreshold: 5,
    producer: {
      send: async (topic, messages) => {
        for (const m of messages)
          sent.push({
            topic,
            key: String(m.key),
            event: JSON.parse(String(m.value)),
          });
      },
    },
  });
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  redis?.disconnect();
  await client?.close();
  await Promise.all([mongo?.stop(), redisContainer?.stop()]);
});

const line = (
  productId: string,
  shopId: ObjectId,
  quantity = 1
): OrderLine => ({
  productId,
  shopId: shopId.toString(),
  title: 'Test product',
  category: 'Fashion',
  quantity,
  totalCents: 2500 * quantity,
});

const setStock = (productId: string, stock: number) =>
  db
    .collection('products')
    .updateOne({ _id: new ObjectId(productId) }, { $set: { stock } });

const slugOf = async (productId: string) =>
  (await db.collection('products').findOne({ _id: new ObjectId(productId) }))!
    .slug as string;

describe('inventory handlers', () => {
  it('evicts the cached pages of the products in an order', async () => {
    const shop = await fixtures.createShop(db);
    const productId = await fixtures.createProduct(db, shop, 50);
    const slug = await slugOf(productId);
    await productCache.getOrLoad(slug, async () => ({ slug } as never));
    expect(await redis.exists(`cache:product:${slug}`)).toBe(1);

    await handlers.OrderPlaced(
      envelope('OrderPlaced', { lines: [line(productId, shop)] }),
      ctx
    );

    expect(await redis.exists(`cache:product:${slug}`)).toBe(0);
  });

  it('alerts once when stock falls to the threshold, and again after a restock', async () => {
    const shop = await fixtures.createShop(db);
    const productId = await fixtures.createProduct(db, shop, 4);
    const alertsFor = () => sent.filter((s) => s.key === productId);
    const placed = () =>
      handlers.OrderPlaced(
        envelope('OrderPlaced', { lines: [line(productId, shop)] }),
        ctx
      );

    await placed();
    await placed();
    expect(alertsFor()).toHaveLength(1);
    expect(alertsFor()[0]).toMatchObject({
      topic: 'inventory-events',
      event: {
        type: 'LowStock',
        data: { productId, shopId: shop.toString(), stock: 4, threshold: 5 },
      },
    });

    // A cancellation brings it back above the threshold...
    await setStock(productId, 9);
    await handlers.OrderCancelled(
      envelope('OrderCancelled', { lines: [line(productId, shop)] }),
      ctx
    );
    // ...so the next time it runs low, the vendor hears again.
    await setStock(productId, 3);
    await placed();
    expect(alertsFor()).toHaveLength(2);
  });

  it('does not alert for products above the threshold', async () => {
    const shop = await fixtures.createShop(db);
    const productId = await fixtures.createProduct(db, shop, 6);
    await handlers.OrderPlaced(
      envelope('OrderPlaced', { lines: [line(productId, shop)] }),
      ctx
    );
    expect(sent.filter((s) => s.key === productId)).toHaveLength(0);
  });

  it('adds a paid order to totalSales once, however often it is delivered', async () => {
    const shop = await fixtures.createShop(db);
    const productId = await fixtures.createProduct(db, shop, 50);
    const paid = envelope('OrderPaid', { lines: [line(productId, shop, 3)] });

    await Promise.all([
      handlers.OrderPaid(paid, ctx),
      handlers.OrderPaid(paid, ctx),
    ]);
    await handlers.OrderPaid(paid, ctx);

    expect(
      (
        await db
          .collection('products')
          .findOne({ _id: new ObjectId(productId) })
      )?.totalSales
    ).toBe(3);
  });
});
