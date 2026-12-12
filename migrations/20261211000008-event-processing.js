// Event processing: each service relays only its own outbox events (the
// relay's index now leads with `source`), consumers record the events they
// have handled (processed_events), and analytics keeps per-shop daily
// sales (shop_daily_stats).

const { listIndexes } = require('./lib/indexes');

// Kafka keeps messages for 7 days, so a redelivery can arrive up to then;
// remembering handled ids for 14 leaves a margin.
const PROCESSED_TTL_SECONDS = 14 * 24 * 60 * 60;

const nonNegativeInt = { bsonType: ['int', 'long'], minimum: 0 };

const indexes = {
  outbox_events: [
    {
      key: { source: 1, createdAt: 1, _id: 1 },
      name: 'outbox_pending_by_source',
      partialFilterExpression: { status: 'pending' },
    },
  ],
  processed_events: [
    {
      key: { consumer: 1, eventId: 1 },
      name: 'processed_events_consumer_eventId_key',
      unique: true,
    },
    {
      key: { processedAt: 1 },
      name: 'processed_events_ttl',
      expireAfterSeconds: PROCESSED_TTL_SECONDS,
    },
  ],
  shop_daily_stats: [
    {
      key: { shopId: 1, day: 1 },
      name: 'shop_daily_stats_shopId_day_key',
      unique: true,
    },
  ],
};

const shopDailyStatsValidator = {
  bsonType: 'object',
  required: ['shopId', 'day'],
  properties: {
    shopId: { bsonType: 'objectId' },
    day: { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    ordersPlaced: nonNegativeInt,
    unitsOrdered: nonNegativeInt,
    grossCents: nonNegativeInt,
    ordersPaid: nonNegativeInt,
    revenueCents: nonNegativeInt,
    ordersCancelled: nonNegativeInt,
  },
};

const createIndexes = async (db) => {
  for (const [name, specs] of Object.entries(indexes)) {
    const collection = db.collection(name);
    const existing = (await listIndexes(collection)).map((i) => i.name);
    for (const { key, name: indexName, ...options } of specs) {
      if (!existing.includes(indexName)) {
        await collection.createIndex(key, { name: indexName, ...options });
      }
    }
  }
};

module.exports = {
  async up(db) {
    // Until now only order-service wrote outbox events.
    await db
      .collection('outbox_events')
      .updateMany(
        { source: { $exists: false } },
        { $set: { source: 'order-service' } }
      );

    const options = {
      validator: { $jsonSchema: shopDailyStatsValidator },
      validationLevel: 'moderate',
      validationAction: 'error',
    };
    if (await db.listCollections({ name: 'shop_daily_stats' }).hasNext()) {
      await db.command({ collMod: 'shop_daily_stats', ...options });
    } else {
      await db.createCollection('shop_daily_stats', options);
    }

    await createIndexes(db);
    // Replaced by outbox_pending_by_source.
    const outbox = db.collection('outbox_events');
    if ((await listIndexes(outbox)).some((i) => i.name === 'outbox_pending')) {
      await outbox.dropIndex('outbox_pending');
    }
  },

  async down(db) {
    const outbox = db.collection('outbox_events');
    if (!(await listIndexes(outbox)).some((i) => i.name === 'outbox_pending')) {
      await outbox.createIndex(
        { createdAt: 1 },
        {
          name: 'outbox_pending',
          partialFilterExpression: { status: 'pending' },
        }
      );
    }
    for (const [name, specs] of Object.entries(indexes)) {
      const collection = db.collection(name);
      const existing = (await listIndexes(collection)).map((i) => i.name);
      for (const { name: indexName } of specs) {
        if (existing.includes(indexName)) await collection.dropIndex(indexName);
      }
    }
    if (await db.listCollections({ name: 'shop_daily_stats' }).hasNext()) {
      await db.command({
        collMod: 'shop_daily_stats',
        validator: {},
        validationLevel: 'off',
      });
    }
  },
};
