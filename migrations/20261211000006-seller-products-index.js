// A seller's product list sorts by { createdAt: -1, _id: -1 } and may
// include deleted products (no isDeleted condition). The old index
// { shopId, isDeleted, createdAt } could serve neither: with isDeleted
// between the equality and the sort key, and no _id at the end, MongoDB
// sorted the seller's products in memory (found by npm run db:explain).
// The new index follows the sort; isDeleted is checked on the fetched
// documents, which costs little for one shop's products.

const { listIndexes } = require('./lib/indexes');

const name = 'products_by_shop';

const recreate = async (collection, key) => {
  const exists = (await listIndexes(collection)).some((i) => i.name === name);
  if (exists) await collection.dropIndex(name);
  await collection.createIndex(key, { name });
};

module.exports = {
  async up(db) {
    await recreate(db.collection('products'), {
      shopId: 1,
      createdAt: -1,
      _id: -1,
    });
  },
  async down(db) {
    await recreate(db.collection('products'), {
      shopId: 1,
      isDeleted: 1,
      createdAt: -1,
    });
  },
};
