// Collections for checkout: orders, shop_orders (one per vendor in an
// order) and outbox_events (events waiting to be published to Kafka).
// Indexes follow the queries in order-service; validators guard the
// invariants every writer must keep (non-negative integer cents, known
// statuses).

const { listIndexes } = require('./lib/indexes');

const statuses = ['PENDING', 'PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED'];
const cents = { bsonType: ['int', 'long'], minimum: 0 };
const historyEntry = {
  bsonType: 'object',
  required: ['status', 'at', 'by'],
  properties: {
    status: { enum: statuses },
    at: { bsonType: 'date' },
    by: { bsonType: 'string' },
  },
};

const validators = {
  orders: {
    bsonType: 'object',
    required: [
      'userId',
      'status',
      'subtotalCents',
      'discountCents',
      'totalCents',
      'idempotencyKey',
      'expiresAt',
      'shippingAddress',
    ],
    properties: {
      userId: { bsonType: 'objectId' },
      status: { enum: statuses },
      subtotalCents: cents,
      discountCents: cents,
      totalCents: cents,
      itemCount: { bsonType: ['int', 'long'], minimum: 1 },
      idempotencyKey: { bsonType: 'string', minLength: 8, maxLength: 128 },
      expiresAt: { bsonType: 'date' },
      history: { bsonType: 'array', items: historyEntry },
    },
  },
  shop_orders: {
    bsonType: 'object',
    required: [
      'orderId',
      'shopId',
      'userId',
      'status',
      'items',
      'subtotalCents',
      'discountCents',
      'totalCents',
    ],
    properties: {
      orderId: { bsonType: 'objectId' },
      shopId: { bsonType: 'objectId' },
      userId: { bsonType: 'objectId' },
      status: { enum: statuses },
      subtotalCents: cents,
      discountCents: cents,
      totalCents: cents,
      items: {
        bsonType: 'array',
        minItems: 1,
        items: {
          bsonType: 'object',
          required: [
            'productId',
            'title',
            'unitPriceCents',
            'quantity',
            'totalCents',
          ],
          properties: {
            productId: { bsonType: 'objectId' },
            unitPriceCents: cents,
            quantity: { bsonType: ['int', 'long'], minimum: 1 },
            totalCents: cents,
          },
        },
      },
      history: { bsonType: 'array', items: historyEntry },
    },
  },
};

const indexes = {
  orders: [
    // Prisma's name, so findUnique({ userId_idempotencyKey }) matches it.
    {
      key: { userId: 1, idempotencyKey: 1 },
      name: 'orders_userId_idempotencyKey_key',
      unique: true,
    },
    // A customer's order history, newest first.
    { key: { userId: 1, createdAt: -1, _id: -1 }, name: 'orders_by_user' },
    // Admin list, optionally by status.
    { key: { status: 1, createdAt: -1, _id: -1 }, name: 'orders_by_status' },
    { key: { createdAt: -1, _id: -1 }, name: 'orders_newest' },
    // Timeout job: unpaid orders past their deadline.
    { key: { status: 1, expiresAt: 1 }, name: 'orders_expiring' },
  ],
  shop_orders: [
    { key: { orderId: 1 }, name: 'shop_orders_by_order' },
    // A vendor's orders, newest first, optionally by status.
    { key: { shopId: 1, createdAt: -1, _id: -1 }, name: 'shop_orders_by_shop' },
    {
      key: { shopId: 1, status: 1, createdAt: -1, _id: -1 },
      name: 'shop_orders_by_shop_status',
    },
    // Sales reports over a date range.
    { key: { status: 1, createdAt: -1 }, name: 'shop_orders_by_status_date' },
  ],
  outbox_events: [
    // The relay reads pending events oldest first; the partial index holds
    // only pending events, so it stays small however many are published.
    {
      key: { createdAt: 1 },
      name: 'outbox_pending',
      partialFilterExpression: { status: 'pending' },
    },
    // Published events are deleted after 7 days.
    {
      key: { publishedAt: 1 },
      name: 'outbox_published_ttl',
      expireAfterSeconds: 7 * 24 * 60 * 60,
    },
  ],
};

const ensureCollection = async (db, name, validator) => {
  const options = {
    validator: { $jsonSchema: validator },
    validationLevel: 'moderate',
    validationAction: 'error',
  };
  const exists = await db.listCollections({ name }).hasNext();
  if (exists) await db.command({ collMod: name, ...options });
  else await db.createCollection(name, options);
};

module.exports = {
  async up(db) {
    for (const [name, validator] of Object.entries(validators)) {
      await ensureCollection(db, name, validator);
    }
    for (const [name, specs] of Object.entries(indexes)) {
      const collection = db.collection(name);
      const existing = (await listIndexes(collection)).map((i) => i.name);
      for (const { key, name: indexName, ...options } of specs) {
        if (!existing.includes(indexName)) {
          await collection.createIndex(key, { name: indexName, ...options });
        }
      }
    }
  },

  async down(db) {
    for (const [name, specs] of Object.entries(indexes)) {
      const collection = db.collection(name);
      const existing = (await listIndexes(collection)).map((i) => i.name);
      for (const { name: indexName } of specs) {
        if (existing.includes(indexName)) await collection.dropIndex(indexName);
      }
    }
    for (const name of Object.keys(validators)) {
      if (await db.listCollections({ name }).hasNext()) {
        await db.command({
          collMod: name,
          validator: {},
          validationLevel: 'off',
        });
      }
    }
  },
};
