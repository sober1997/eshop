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
  price = 25,
  // Any other fields (title, tags...), over the defaults.
  fields: Record<string, unknown> = {}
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
    ...fields,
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

// An order split across shops, written directly (no stock is reserved):
// for tests of what happens after checkout, such as payment.
export const createOrder = async (
  db: Db,
  {
    userId,
    shops,
    status = 'PENDING',
    expiresAt = new Date(Date.now() + 60 * 60 * 1000),
  }: {
    userId: string;
    // One shop order per entry, with one line of this total.
    shops: { shopId: ObjectId; totalCents: number }[];
    status?: string;
    expiresAt?: Date;
  }
) => {
  const orderId = new ObjectId();
  const now = new Date();
  const totalCents = shops.reduce((sum, s) => sum + s.totalCents, 0);
  const history = [{ status, at: now, by: 'customer' }];
  const shopOrders = shops.map((s) => ({
    _id: new ObjectId(),
    orderId,
    shopId: s.shopId,
    userId: new ObjectId(userId),
    status,
    items: [
      {
        productId: new ObjectId(),
        title: 'Item',
        slug: 'item',
        category: 'Fashion',
        unitPriceCents: s.totalCents,
        quantity: 1,
        discountCents: 0,
        totalCents: s.totalCents,
      },
    ],
    subtotalCents: s.totalCents,
    discountCents: 0,
    totalCents: s.totalCents,
    history,
    createdAt: now,
    updatedAt: now,
  }));
  await db.collection('orders').insertOne({
    _id: orderId,
    userId: new ObjectId(userId),
    status,
    currency: 'usd',
    subtotalCents: totalCents,
    discountCents: 0,
    totalCents,
    itemCount: shops.length,
    shippingAddress: {
      name: 'Ada',
      line1: '1 Main St',
      city: 'Springfield',
      postalCode: '12345',
      country: 'US',
    },
    idempotencyKey: `key-${orderId}`,
    expiresAt,
    history,
    createdAt: now,
    updatedAt: now,
  });
  await db.collection('shop_orders').insertMany(shopOrders);
  return {
    orderId: orderId.toString(),
    totalCents,
    shopOrders: shopOrders.map((s) => ({
      shopOrderId: s._id.toString(),
      shopId: s.shopId.toString(),
      totalCents: s.totalCents,
    })),
  };
};
