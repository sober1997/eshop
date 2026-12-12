import { ObjectId, type Db } from 'mongodb';

// Minimal valid documents for integration tests, written with the driver
// so a test controls exactly what is in the database.

export const createShop = async (db: Db, sellerEmail?: string) => {
  const sellerId = new ObjectId();
  const shopId = new ObjectId();
  const now = new Date();
  await db.collection('sellers').insertOne({
    _id: sellerId,
    name: 'Seller',
    email: sellerEmail ?? `${sellerId}@test.local`,
    phone_number: '1',
    country: 'US',
    password: '!',
    createdAt: now,
    updatedAt: now,
  });
  await db.collection('shops').insertOne({
    _id: shopId,
    name: `Shop ${shopId}`,
    category: 'Fashion',
    address: 'a',
    socialLinks: [],
    ratings: 0,
    sellerId,
    followerIds: [],
    createdAt: now,
    updatedAt: now,
  });
  return shopId;
};

export const createProduct = async (
  db: Db,
  shopId: ObjectId,
  stock: number,
  price = 25
) => {
  const _id = new ObjectId();
  const now = new Date();
  await db.collection('products').insertOne({
    _id,
    title: `P ${_id}`,
    slug: `p-${_id}`,
    category: 'Fashion',
    subCategory: 'Clothing',
    short_description: 's',
    detailed_description: 'd',
    tags: [],
    colors: [],
    sizes: [],
    stock,
    sale_price: price,
    regular_price: price,
    ratings: 5,
    totalSales: 0,
    custom_properties: [],
    discount_codes: [],
    status: 'Active',
    isDeleted: false,
    shopId,
    createdAt: now,
    updatedAt: now,
  });
  return _id.toString();
};

export const createCustomers = async (db: Db, count: number) => {
  const now = new Date();
  const users = Array.from({ length: count }, (_, i) => ({
    _id: new ObjectId(),
    name: `C${i}`,
    email: `c${i}-${new ObjectId()}@test.local`,
    role: 'customer',
    following: [],
    createdAt: now,
    updatedAt: now,
  }));
  await db.collection('users').insertMany(users);
  return users.map((u) => u._id.toString());
};

export const stockOf = async (db: Db, productId: string) =>
  (await db.collection('products').findOne({ _id: new ObjectId(productId) }))
    ?.stock;
