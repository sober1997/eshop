// Seeds a reproducible demo catalog: sellers, their shops and products.
// The same arguments always produce the same data (seeded random numbers),
// so benchmarks and index checks run against identical datasets.
//
//   npm run db:seed                       20 shops, 2,000 products
//   npm run db:seed -- --shops 50 --products 20000
//   npm run db:seed -- --reset            remove the seeded data only
//
// Seeded documents are marked (emails @seed.eshop.test, slugs seed-...) so
// --reset never touches real data. Seeded sellers cannot sign in.
import { MongoClient, ObjectId } from 'mongodb';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : Number(args[i + 1]);
};
const SHOPS = option('shops', 20);
const PRODUCTS = option('products', 2000);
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
const adjectives = ['Warm', 'Waterproof', 'Lightweight', 'Durable', 'Compact', 'Classic', 'Premium', 'Eco', 'Wireless', 'Foldable'];
const brands = ['Northpeak', 'Aurora', 'Kestrel', 'Lumen', 'Tidewater', 'Basalt', 'Juniper'];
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
    await db.collection('shops').find({ sellerId: { $in: sellerIds } }, { projection: { _id: 1 } }).toArray()
  ).map((s) => s._id);
  const removed = await db.collection('products').deleteMany({ slug: /^seed-/ });
  await db.collection('shops').deleteMany({ _id: { $in: shopIds } });
  await db.collection('sellers').deleteMany({ _id: { $in: sellerIds } });
  console.log(`removed ${removed.deletedCount} seeded products, ${shopIds.length} shops`);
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
    const category = random() < 0.6 ? shop.category : pick(Object.keys(catalog));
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
      slug: `seed-${i + 1}-${adjective}-${noun}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      category,
      subCategory,
      short_description: `A ${adjective.toLowerCase()} ${noun.toLowerCase()} by ${brand}.`,
      detailed_description: `<p>The ${brand} ${adjective} ${noun} is a seeded demo product.</p>`,
      tags: [noun.toLowerCase(), adjective.toLowerCase(), category.toLowerCase()],
      brand,
      colors: [pick(colors), pick(colors)].filter((c, j, all) => all.indexOf(c) === j),
      sizes: category === 'Fashion' ? sizes.slice(0, 2 + Math.floor(random() * 4)) : [],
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
    });
  }
  for (let i = 0; i < products.length; i += 1000) {
    await db.collection('products').insertMany(products.slice(i, i + 1000), { ordered: false });
  }
  console.log(`seeded ${SHOPS} shops and ${PRODUCTS} products`);
} finally {
  await client.close();
}
