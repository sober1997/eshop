// Seeds a reproducible demo catalog: sellers, their shops and products,
// plus customers with an order history. The same arguments always produce
// the same data (seeded random numbers), so benchmarks and index checks run
// against identical datasets.
//
//   npm run db:seed                 20 shops, 2,000 products, 3,000 orders
//   npm run db:seed -- --shops 50 --products 20000 --customers 1000 --orders 50000
//   npm run db:seed -- --reset      remove the seeded data only
//
// Seeded documents are marked (emails @seed.eshop.test, slugs seed-...) so
// --reset never touches real data. Seeded sellers and customers cannot
// sign in.
//
// Orders are history, written directly: they do not reserve stock and
// none is left PENDING, so the expiry job never "releases" stock that was
// never taken.
import { MongoClient, ObjectId } from 'mongodb';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : Number(args[i + 1]);
};
const SHOPS = option('shops', 20);
const PRODUCTS = option('products', 2000);
const CUSTOMERS = option('customers', 200);
const ORDERS = option('orders', 3000);
const RESET_ONLY = args.includes('--reset');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL');
  process.exit(1);
}

// mulberry32: a small, fast PRNG with a fixed seed.
let state = 0x5eed;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const between = (min, max) => min + random() * (max - min);

const catalog = {
  Electronics: {
    'Mobile Phones': ['Phone', 'Smartphone', 'Phone Case', 'Charger'],
    Laptops: ['Laptop', 'Ultrabook', 'Laptop Sleeve', 'Docking Station'],
  },
  Fashion: {
    Clothing: ['Jacket', 'Raincoat', 'Hoodie', 'T-Shirt', 'Jeans', 'Sweater'],
    Shoes: ['Running Shoes', 'Hiking Boots', 'Sneakers', 'Sandals'],
  },
  'Home & Kitchen': {
    Furniture: ['Desk', 'Chair', 'Bookshelf'],
    Appliances: ['Kettle', 'Blender', 'Toaster'],
    Decor: ['Lamp', 'Rug', 'Vase'],
  },
  'Sports & Fitness': {
    'Exercise Equipment': ['Yoga Mat', 'Dumbbells', 'Kettlebell'],
    'Outdoor Gear': ['Tent', 'Backpack', 'Sleeping Bag'],
  },
  Toys: {
    'Action Figures': ['Robot Figure', 'Hero Figure'],
    Dolls: ['Doll', 'Doll House'],
    'Educational Toys': ['Puzzle', 'Building Blocks', 'Science Kit'],
  },
};
const adjectives = [
  'Warm',
  'Waterproof',
  'Lightweight',
  'Durable',
  'Compact',
  'Classic',
  'Premium',
  'Eco',
  'Wireless',
  'Foldable',
];
const brands = [
  'Northpeak',
  'Aurora',
  'Kestrel',
  'Lumen',
  'Tidewater',
  'Basalt',
  'Juniper',
];
const colors = ['black', 'white', 'red', 'blue', 'green', 'grey'];
const sizes = ['XS', 'S', 'M', 'L', 'XL'];

const client = new MongoClient(url);
try {
  const db = client.db();
  const seededSellers = await db
    .collection('sellers')
    .find({ email: /@seed\.eshop\.test$/ }, { projection: { _id: 1 } })
    .toArray();
  const sellerIds = seededSellers.map((s) => s._id);
  const shopIds = (
    await db
      .collection('shops')
      .find({ sellerId: { $in: sellerIds } }, { projection: { _id: 1 } })
      .toArray()
  ).map((s) => s._id);
  const customerIds = (
    await db
      .collection('users')
      .find({ email: /@seed\.eshop\.test$/ }, { projection: { _id: 1 } })
      .toArray()
  ).map((u) => u._id);
  const orderIds = (
    await db
      .collection('orders')
      .find({ userId: { $in: customerIds } }, { projection: { _id: 1 } })
      .toArray()
  ).map((o) => o._id);
  await db.collection('shop_orders').deleteMany({ orderId: { $in: orderIds } });
  await db.collection('orders').deleteMany({ _id: { $in: orderIds } });
  await db.collection('users').deleteMany({ _id: { $in: customerIds } });
  const removed = await db
    .collection('products')
    .deleteMany({ slug: /^seed-/ });
  await db.collection('shops').deleteMany({ _id: { $in: shopIds } });
  await db.collection('sellers').deleteMany({ _id: { $in: sellerIds } });
  console.log(
    `removed ${removed.deletedCount} seeded products, ${shopIds.length} shops, ` +
      `${customerIds.length} customers, ${orderIds.length} orders`
  );
  if (RESET_ONLY) process.exit(0);

  const now = Date.now();
  const sellers = [];
  const shops = [];
  for (let i = 0; i < SHOPS; i++) {
    const sellerId = new ObjectId();
    const createdAt = new Date(now - between(30, 365) * 86400000);
    const category = pick(Object.keys(catalog));
    sellers.push({
      _id: sellerId,
      name: `Seed Seller ${i + 1}`,
      email: `seller${i + 1}@seed.eshop.test`,
      phone_number: '+1 555 0100',
      country: 'US',
      // Not a bcrypt hash, so no password matches: seeded sellers cannot sign in.
      password: '!',
      createdAt,
      updatedAt: createdAt,
    });
    shops.push({
      _id: new ObjectId(),
      name: `${pick(brands)} ${category} Store ${i + 1}`,
      bio: 'Seeded demo shop',
      category,
      address: `${i + 1} Market Street`,
      opening_hours: 'Mon-Fri 9-17',
      socialLinks: [],
      ratings: Math.round(between(3, 5) * 10) / 10,
      sellerId,
      followerIds: [],
      createdAt,
      updatedAt: createdAt,
    });
  }
  await db.collection('sellers').insertMany(sellers);
  await db.collection('shops').insertMany(shops);

  const products = [];
  for (let i = 0; i < PRODUCTS; i++) {
    const shop = pick(shops);
    const category =
      random() < 0.6 ? shop.category : pick(Object.keys(catalog));
    const subCategory = pick(Object.keys(catalog[category]));
    const noun = pick(catalog[category][subCategory]);
    const adjective = pick(adjectives);
    const brand = pick(brands);
    const regular = Math.round(between(5, 500)) + 0.99;
    const sale = Math.round(regular * between(0.6, 1) * 100) / 100;
    const createdAt = new Date(now - between(0, 180) * 86400000);
    const isEvent = random() < 0.1;
    products.push({
      title: `${brand} ${adjective} ${noun}`,
      slug: `seed-${i + 1}-${adjective}-${noun}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-'),
      category,
      subCategory,
      short_description: `A ${adjective.toLowerCase()} ${noun.toLowerCase()} by ${brand}.`,
      detailed_description: `<p>The ${brand} ${adjective} ${noun} is a seeded demo product.</p>`,
      tags: [
        noun.toLowerCase(),
        adjective.toLowerCase(),
        category.toLowerCase(),
      ],
      brand,
      colors: [pick(colors), pick(colors)].filter(
        (c, j, all) => all.indexOf(c) === j
      ),
      sizes:
        category === 'Fashion'
          ? sizes.slice(0, 2 + Math.floor(random() * 4))
          : [],
      ...(isEvent && {
        starting_date: new Date(now - 86400000),
        ending_date: new Date(now + 7 * 86400000),
      }),
      stock: Math.floor(between(0, 200)),
      sale_price: sale,
      regular_price: regular,
      ratings: Math.round(between(1, 5) * 10) / 10,
      totalSales: Math.floor(random() ** 3 * 5000),
      custom_properties: [],
      custom_sepcifications: [],
      cashOnDelivery: 'yes',
      discount_codes: [],
      status: 'Active',
      isDeleted: random() < 0.03,
      shopId: shop._id,
      createdAt,
      updatedAt: createdAt,
      // Queued for the search indexer (product-service embeds it).
      embeddingDue: createdAt,
    });
  }
  for (let i = 0; i < products.length; i += 1000) {
    await db
      .collection('products')
      .insertMany(products.slice(i, i + 1000), { ordered: false });
  }
  console.log(`seeded ${SHOPS} shops and ${PRODUCTS} products`);

  const customers = [];
  for (let i = 0; i < CUSTOMERS; i++) {
    const createdAt = new Date(now - between(30, 365) * 86400000);
    customers.push({
      _id: new ObjectId(),
      name: `Seed Customer ${i + 1}`,
      email: `customer${i + 1}@seed.eshop.test`,
      // Not a bcrypt hash: seeded customers cannot sign in either.
      password: '!',
      role: 'customer',
      following: [],
      createdAt,
      updatedAt: createdAt,
    });
  }
  if (customers.length) await db.collection('users').insertMany(customers);

  const live = products.filter((p) => !p.isDeleted);
  const minutes = (date, n) => new Date(date.getTime() + n * 60000);
  // Most history is delivered; a share is in flight or was cancelled.
  const finalStatus = () => {
    const r = random();
    if (r < 0.55) return 'DELIVERED';
    if (r < 0.7) return 'SHIPPED';
    if (r < 0.85) return 'PAID';
    return 'CANCELLED';
  };
  const orders = [];
  const shopOrders = [];
  for (let i = 0; i < ORDERS && customers.length && live.length; i++) {
    const customer = pick(customers);
    const createdAt = new Date(now - between(0, 120) * 86400000);
    const status = finalStatus();
    const history = [{ status: 'PENDING', at: createdAt, by: 'customer' }];
    if (status === 'CANCELLED') {
      history.push({
        status: 'CANCELLED',
        at: minutes(createdAt, 30),
        by: 'system',
        reason: 'payment timeout',
      });
    } else {
      history.push({ status: 'PAID', at: minutes(createdAt, 2), by: 'system' });
      if (status !== 'PAID')
        history.push({
          status: 'SHIPPED',
          at: minutes(createdAt, 1440),
          by: 'seller',
        });
      if (status === 'DELIVERED')
        history.push({
          status: 'DELIVERED',
          at: minutes(createdAt, 4320),
          by: 'seller',
        });
    }
    const updatedAt = history[history.length - 1].at;

    // 1-4 lines, grouped into one shop order per vendor.
    const byShop = new Map();
    const lines = 1 + Math.floor(random() ** 2 * 4);
    for (let j = 0; j < lines; j++) {
      const product = pick(live);
      const quantity = 1 + Math.floor(random() ** 3 * 3);
      const unitPriceCents = Math.round(product.sale_price * 100);
      const key = String(product.shopId);
      if (!byShop.has(key))
        byShop.set(key, { shopId: product.shopId, items: [] });
      byShop.get(key).items.push({
        productId: product._id,
        title: product.title,
        slug: product.slug,
        category: product.category,
        unitPriceCents,
        quantity,
        discountCents: 0,
        totalCents: unitPriceCents * quantity,
      });
    }

    const orderId = new ObjectId();
    let totalCents = 0;
    let itemCount = 0;
    for (const { shopId, items } of byShop.values()) {
      const total = items.reduce((sum, item) => sum + item.totalCents, 0);
      totalCents += total;
      itemCount += items.reduce((sum, item) => sum + item.quantity, 0);
      shopOrders.push({
        orderId,
        shopId,
        userId: customer._id,
        status,
        items,
        subtotalCents: total,
        discountCents: 0,
        totalCents: total,
        history,
        createdAt,
        updatedAt,
      });
    }
    orders.push({
      _id: orderId,
      userId: customer._id,
      status,
      currency: 'usd',
      subtotalCents: totalCents,
      discountCents: 0,
      totalCents,
      itemCount,
      shippingAddress: {
        name: customer.name,
        line1: `${1 + Math.floor(random() * 999)} Seed Avenue`,
        city: 'Springfield',
        postalCode: '12345',
        country: 'US',
      },
      idempotencyKey: `seed-order-${i + 1}`,
      expiresAt: minutes(createdAt, 30),
      ...(status === 'CANCELLED'
        ? { cancelledAt: updatedAt }
        : { paidAt: history[1].at }),
      history,
      createdAt,
      updatedAt,
    });
  }
  for (let i = 0; i < orders.length; i += 1000) {
    await db
      .collection('orders')
      .insertMany(orders.slice(i, i + 1000), { ordered: false });
  }
  for (let i = 0; i < shopOrders.length; i += 1000) {
    await db
      .collection('shop_orders')
      .insertMany(shopOrders.slice(i, i + 1000), { ordered: false });
  }
  console.log(
    `seeded ${customers.length} customers, ${orders.length} orders (${shopOrders.length} shop orders)`
  );
} finally {
  await client.close();
}
