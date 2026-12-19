// Catalog listings sort on a key that often ties (many products share a
// price or a sales count), so the API adds _id as a tie-breaker to keep
// pages stable: without it, a product can appear on two pages or on none.
// An index serves a sort only if it contains every sort key in order, so
// the catalog indexes gain a trailing _id, and two indexes are added for
// listings without a category filter (the storefront's default view).
//
// It also seeds the category tree, which the API gateway used to create
// on startup. Seeding data is a migration's job, not a gateway's.

const { listIndexes } = require('./lib/indexes');

const replaced = [
  {
    name: 'products_catalog_newest',
    old: { isDeleted: 1, category: 1, createdAt: -1 },
    key: { isDeleted: 1, category: 1, createdAt: -1, _id: -1 },
  },
  {
    name: 'products_catalog_price',
    old: { isDeleted: 1, category: 1, sale_price: 1 },
    // Also serves price_desc ({ sale_price: -1, _id: -1 }) read backwards.
    key: { isDeleted: 1, category: 1, sale_price: 1, _id: 1 },
  },
  {
    name: 'products_catalog_top_sales',
    old: { isDeleted: 1, totalSales: -1 },
    key: { isDeleted: 1, totalSales: -1, _id: -1 },
  },
];

const added = [
  {
    name: 'products_all_newest',
    key: { isDeleted: 1, createdAt: -1, _id: -1 },
  },
  { name: 'products_all_price', key: { isDeleted: 1, sale_price: 1, _id: 1 } },
];

const defaultCategories = {
  categories: [
    'Electronics',
    'Fashion',
    'Home & Kitchen',
    'Sports & Fitness',
    'Toys',
  ],
  subCategories: {
    Electronics: ['Mobile Phones', 'Laptops'],
    Fashion: ['Clothing', 'Shoes'],
    'Home & Kitchen': ['Furniture', 'Appliances', 'Decor'],
    'Sports & Fitness': ['Exercise Equipment', 'Outdoor Gear'],
    Toys: ['Action Figures', 'Dolls', 'Educational Toys'],
  },
};

const recreate = async (collection, name, key) => {
  const exists = (await listIndexes(collection)).some((i) => i.name === name);
  if (exists) await collection.dropIndex(name);
  await collection.createIndex(key, { name });
};

module.exports = {
  async up(db) {
    const products = db.collection('products');
    for (const { name, key } of replaced) await recreate(products, name, key);
    for (const { name, key } of added) await recreate(products, name, key);

    const siteConfig = db.collection('site_config');
    if ((await siteConfig.countDocuments()) === 0) {
      await siteConfig.insertOne(defaultCategories);
    }
  },

  async down(db) {
    const products = db.collection('products');
    for (const { name } of added) {
      const exists = (await listIndexes(products)).some((i) => i.name === name);
      if (exists) await products.dropIndex(name);
    }
    for (const { name, old } of replaced) await recreate(products, name, old);
    // The category tree is left in place: it may have been edited since.
  },
};
