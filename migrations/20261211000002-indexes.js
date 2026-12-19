// Every index in the database is defined here. Migrations are the single
// owner of indexes because `prisma db push` drops any index Prisma cannot
// declare (text and partial indexes), so do not run `prisma db push`
// against a database managed by these migrations.
//
// The @unique attributes in schema.prisma stay, because Prisma needs them
// for findUnique(); their indexes are created here with Prisma's names.
//
// Compound index fields follow the ESR rule: Equality filters first, then
// the Sort key, then Range filters, so a single index can serve
// filter + sort + pagination without an in-memory sort.

const { listIndexes } = require('./lib/indexes');

const indexes = {
  users: [
    { key: { email: 1 }, name: 'users_email_key', unique: true },
    // Partial, not plain unique: most users have no googleId, and a plain
    // unique index treats every missing value as null, so the second
    // password-only user would fail with a duplicate key error.
    {
      key: { googleId: 1 },
      name: 'users_googleId_key',
      unique: true,
      partialFilterExpression: { googleId: { $type: 'string' } },
    },
  ],
  sellers: [{ key: { email: 1 }, name: 'sellers_email_key', unique: true }],
  shops: [{ key: { sellerId: 1 }, name: 'shops_sellerId_key', unique: true }],
  discount_codes: [
    {
      key: { discountCode: 1 },
      name: 'discount_codes_discountCode_key',
      unique: true,
    },
  ],
  userAnalytics: [
    { key: { userId: 1 }, name: 'userAnalytics_userId_key', unique: true },
  ],
  productAnalytics: [
    {
      key: { productId: 1 },
      name: 'productAnalytics_productId_key',
      unique: true,
    },
  ],
  products: [
    { key: { slug: 1 }, name: 'products_slug_key', unique: true },
    // Catalog, newest first, optionally within a category.
    {
      key: { isDeleted: 1, category: 1, createdAt: -1 },
      name: 'products_catalog_newest',
    },
    // Catalog by price within a category (sort and range on price).
    {
      key: { isDeleted: 1, category: 1, sale_price: 1 },
      name: 'products_catalog_price',
    },
    // Catalog, best sellers first.
    {
      key: { isDeleted: 1, totalSales: -1 },
      name: 'products_catalog_top_sales',
    },
    // A seller's own products, newest first.
    {
      key: { shopId: 1, isDeleted: 1, createdAt: -1 },
      name: 'products_by_shop',
    },
    // Hourly cleanup job: soft-deleted products past their deletion time.
    {
      key: { isDeleted: 1, deletedAt: 1 },
      name: 'products_pending_deletion',
    },
    // Keyword search (GET /products?q=). A collection can have only one
    // text index, so it covers every searched field; weights rank a title
    // match above a tag, brand or description match.
    {
      key: {
        title: 'text',
        tags: 'text',
        brand: 'text',
        short_description: 'text',
      },
      name: 'products_text_search',
      weights: { title: 10, tags: 5, brand: 3, short_description: 1 },
      default_language: 'english',
    },
  ],
};

// Indexes Prisma created under other names before migrations took over.
const legacyIndexNames = {
  products: [
    'products_isDeleted_category_createdAt_idx',
    'products_isDeleted_category_sale_price_idx',
    'products_isDeleted_totalSales_idx',
    'products_shopId_isDeleted_createdAt_idx',
    'products_isDeleted_deletedAt_idx',
  ],
};

const sameOptions = (existing, wanted) =>
  JSON.stringify(existing.key) === JSON.stringify(wanted.key) &&
  Boolean(existing.unique) === Boolean(wanted.unique) &&
  JSON.stringify(existing.partialFilterExpression ?? null) ===
    JSON.stringify(wanted.partialFilterExpression ?? null);

// Creates the index, replacing an existing one with the same name but
// different options (e.g. the old non-partial googleId index).
const ensureIndex = async (collection, { key, name, ...options }) => {
  const existing = (await listIndexes(collection)).find((i) => i.name === name);
  if (existing) {
    // A text index's key is stored in an internal form (_fts/_ftsx), so it
    // is matched by name only.
    const isText = existing.key._fts === 'text';
    if (isText || sameOptions(existing, { key, ...options })) return;
    await collection.dropIndex(name);
  }
  await collection.createIndex(key, { name, ...options });
};

const dropIfExists = async (collection, name) => {
  const exists = (await listIndexes(collection)).some((i) => i.name === name);
  if (exists) await collection.dropIndex(name);
};

module.exports = {
  async up(db) {
    for (const [collectionName, names] of Object.entries(legacyIndexNames)) {
      for (const name of names) {
        await dropIfExists(db.collection(collectionName), name);
      }
    }
    for (const [collectionName, specs] of Object.entries(indexes)) {
      for (const spec of specs) {
        await ensureIndex(db.collection(collectionName), spec);
      }
    }
  },

  async down(db) {
    // Remove the non-unique indexes; unique ones existed before this
    // migration and still guard data integrity.
    for (const [collectionName, specs] of Object.entries(indexes)) {
      for (const spec of specs.filter((s) => !s.unique)) {
        await dropIfExists(db.collection(collectionName), spec.name);
      }
    }
  },
};
