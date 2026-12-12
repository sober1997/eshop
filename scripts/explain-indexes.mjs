// Checks with explain() that every hot query is served by the index meant
// for it: no collection scan and no in-memory (blocking) sort.
//
//   npm run db:explain              (uses DATABASE_URL)
//
// Run it on a database with data (npm run db:seed): on an empty collection
// every candidate plan returns nothing at once, so the planner has
// nothing to choose by. The queries mirror what the services send. Catalog listings run as an
// aggregation whose leading $match and $sort MongoDB pushes down to the
// same query planner, so explaining the equivalent find() shows the plan
// they get. Exits with 1 if any query is not served as expected.
import { MongoClient, ObjectId } from 'mongodb';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL');
  process.exit(1);
}

const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

let someShop;
let someCustomer;
let someOrder;
const buildChecks = () => [
  {
    name: 'Storefront, newest first',
    collection: 'products',
    filter: { isDeleted: false },
    sort: { createdAt: -1, _id: -1 },
    index: 'products_all_newest',
  },
  {
    name: 'Category, newest first',
    collection: 'products',
    filter: { isDeleted: false, category: 'Fashion' },
    sort: { createdAt: -1, _id: -1 },
    index: 'products_catalog_newest',
  },
  {
    name: 'Category and price range, cheapest first',
    collection: 'products',
    filter: {
      isDeleted: false,
      category: 'Fashion',
      sale_price: { $gte: 10, $lte: 100 },
    },
    sort: { sale_price: 1, _id: 1 },
    index: 'products_catalog_price',
  },
  {
    name: 'Category, most expensive first (index read backwards)',
    collection: 'products',
    filter: { isDeleted: false, category: 'Fashion' },
    sort: { sale_price: -1, _id: -1 },
    index: 'products_catalog_price',
  },
  {
    name: 'All categories, price range',
    collection: 'products',
    filter: { isDeleted: false, sale_price: { $gte: 10, $lte: 100 } },
    sort: { sale_price: 1, _id: 1 },
    index: 'products_all_price',
  },
  {
    name: 'Best sellers',
    collection: 'products',
    filter: { isDeleted: false },
    sort: { totalSales: -1, _id: -1 },
    index: 'products_catalog_top_sales',
  },
  {
    name: "A seller's products, including deleted",
    collection: 'products',
    filter: { shopId: someShop },
    sort: { createdAt: -1, _id: -1 },
    index: 'products_by_shop',
  },
  {
    name: "A seller's live products",
    collection: 'products',
    filter: { shopId: someShop, isDeleted: false },
    sort: { createdAt: -1, _id: -1 },
    index: 'products_by_shop',
  },
  {
    name: 'Keyword search',
    collection: 'products',
    filter: { $text: { $search: 'waterproof jacket' }, isDeleted: false },
    index: 'products_text_search',
    // A text query sorts by score in memory by design: it has to score
    // every match before it can rank them.
    allowSort: true,
  },
  {
    name: 'Product page',
    collection: 'products',
    filter: { slug: 'red-jacket' },
    index: 'products_slug_key',
  },
  {
    name: 'Cleanup: products past their restore window',
    collection: 'products',
    filter: { isDeleted: true, deletedAt: { $lte: new Date() } },
    index: 'products_pending_deletion',
  },
  {
    name: 'Cleanup: unattached uploads older than a day',
    collection: 'images',
    filter: { kind: 'product', productId: null, createdAt: { $lt: dayAgo } },
    index: 'images_unattached_by_age',
  },
  {
    name: "A shop's uploads",
    collection: 'images',
    filter: { shopId: someShop, productId: null },
    index: 'images_by_shop',
  },
  {
    name: "A customer's order history",
    collection: 'orders',
    filter: { userId: someCustomer },
    sort: { createdAt: -1, _id: -1 },
    index: 'orders_by_user',
  },
  {
    name: 'Admin: orders in one status',
    collection: 'orders',
    filter: { status: 'PAID' },
    sort: { createdAt: -1, _id: -1 },
    index: 'orders_by_status',
  },
  {
    name: 'Admin: all orders, newest first',
    collection: 'orders',
    filter: {},
    sort: { createdAt: -1, _id: -1 },
    index: 'orders_newest',
  },
  {
    name: 'Expiry job: unpaid orders past their deadline',
    collection: 'orders',
    filter: { status: 'PENDING', expiresAt: { $lte: new Date() } },
    sort: { expiresAt: 1 },
    index: 'orders_expiring',
  },
  {
    name: 'The shop orders of one order',
    collection: 'shop_orders',
    filter: { orderId: someOrder },
    index: 'shop_orders_by_order',
  },
  {
    name: "A seller's orders",
    collection: 'shop_orders',
    filter: { shopId: someShop },
    sort: { createdAt: -1, _id: -1 },
    index: 'shop_orders_by_shop',
  },
  {
    name: "A seller's orders in one status",
    collection: 'shop_orders',
    filter: { shopId: someShop, status: 'SHIPPED' },
    sort: { createdAt: -1, _id: -1 },
    index: 'shop_orders_by_shop_status',
  },
  {
    // The $match of the admin sales-by-category report.
    name: 'Sales report: sold shop orders in a date range',
    collection: 'shop_orders',
    filter: {
      status: { $in: ['PAID', 'SHIPPED', 'DELIVERED'] },
      createdAt: { $gte: monthAgo },
    },
    index: 'shop_orders_by_status_date',
    // The report groups everything it matches, so order does not matter.
    allowSort: true,
  },
  {
    name: "Outbox relay: a service's oldest unpublished events",
    collection: 'outbox_events',
    filter: { source: 'order-service', status: 'pending' },
    sort: { createdAt: 1, _id: 1 },
    index: 'outbox_pending_by_source',
  },
];

// Walks the winning plan tree and collects its stages.
const stagesOf = (plan, acc = []) => {
  if (!plan) return acc;
  acc.push(plan);
  for (const child of [plan.inputStage, ...(plan.inputStages ?? [])]) {
    stagesOf(child, acc);
  }
  return acc;
};

const client = new MongoClient(url);
let failures = 0;
try {
  const db = client.db();
  // Use the shop with the most products, so the shop queries have data.
  const [busiest] = await db
    .collection('products')
    .aggregate([{ $sortByCount: '$shopId' }, { $limit: 1 }])
    .toArray();
  someShop = busiest?._id ?? new ObjectId();
  const [loyal] = await db
    .collection('orders')
    .aggregate([{ $sortByCount: '$userId' }, { $limit: 1 }])
    .toArray();
  someCustomer = loyal?._id ?? new ObjectId();
  someOrder =
    (await db.collection('orders').findOne({}, { projection: { _id: 1 } }))
      ?._id ?? new ObjectId();

  for (const check of buildChecks()) {
    let cursor = db.collection(check.collection).find(check.filter).limit(20);
    if (check.sort) cursor = cursor.sort(check.sort);
    const explain = await cursor.explain('executionStats');
    // Slot-based engine plans nest the classic plan under queryPlan.
    const winning =
      explain.queryPlanner.winningPlan.queryPlan ??
      explain.queryPlanner.winningPlan;
    const stages = stagesOf(winning);
    const names = stages.map((s) => s.stage);
    const indexes = stages.map((s) => s.indexName).filter(Boolean);
    const stats = explain.executionStats;

    const problems = [];
    if (names.includes('COLLSCAN')) problems.push('collection scan');
    if (!indexes.includes(check.index)) {
      problems.push(
        `expected ${check.index}, used ${indexes.join(', ') || 'none'}`
      );
    }
    if (!check.allowSort && names.includes('SORT'))
      problems.push('in-memory sort');

    const ok = problems.length === 0;
    if (!ok) failures++;
    console.log(
      `${ok ? 'OK  ' : 'FAIL'} ${check.name}\n` +
        `     plan: ${names.join(' <- ')}  index: ${
          indexes.join(', ') || '-'
        }\n` +
        `     examined ${stats.totalKeysExamined} keys, ${stats.totalDocsExamined} docs, ` +
        `returned ${stats.nReturned}` +
        (ok ? '' : `\n     problem: ${problems.join('; ')}`)
    );
  }
} finally {
  await client.close();
}

console.log(
  failures
    ? `\n${failures} queries are not served as expected`
    : '\nAll queries use their index'
);
process.exit(failures ? 1 : 0);
