// Payments: one document per order (payment-service), holding the Stripe
// PaymentIntent and the transfers to each vendor.

const { listIndexes } = require('./lib/indexes');

const indexes = [
  // One payment per order: a retried or concurrent "pay" request finds the
  // existing payment instead of creating a second PaymentIntent.
  { key: { orderId: 1 }, name: 'payments_orderId_key', unique: true },
  // Webhooks find the payment by its PaymentIntent.
  { key: { intentId: 1 }, name: 'payments_intentId_key', unique: true },
];

const nonNegativeInt = { bsonType: ['int', 'long'], minimum: 0 };

const validator = {
  bsonType: 'object',
  required: [
    'orderId',
    'userId',
    'provider',
    'intentId',
    'amountCents',
    'currency',
    'status',
  ],
  properties: {
    orderId: { bsonType: 'objectId' },
    userId: { bsonType: 'objectId' },
    provider: { enum: ['stripe'] },
    intentId: { bsonType: 'string', minLength: 1 },
    amountCents: { bsonType: ['int', 'long'], minimum: 1 },
    currency: { bsonType: 'string', pattern: '^[a-z]{3}$' },
    status: {
      enum: [
        'requires_payment',
        'succeeded',
        'failed',
        'cancelled',
        'refunded',
      ],
    },
    transfers: {
      bsonType: 'array',
      items: {
        bsonType: 'object',
        required: [
          'shopOrderId',
          'shopId',
          'amountCents',
          'feeCents',
          'status',
        ],
        properties: {
          amountCents: nonNegativeInt,
          feeCents: nonNegativeInt,
          status: { enum: ['paid', 'skipped', 'failed'] },
        },
      },
    },
  },
};

module.exports = {
  async up(db) {
    const options = {
      validator: { $jsonSchema: validator },
      validationLevel: 'strict',
      validationAction: 'error',
    };
    if (await db.listCollections({ name: 'payments' }).hasNext()) {
      await db.command({ collMod: 'payments', ...options });
    } else {
      await db.createCollection('payments', options);
    }
    const payments = db.collection('payments');
    const existing = (await listIndexes(payments)).map((i) => i.name);
    for (const { key, name, ...rest } of indexes) {
      if (!existing.includes(name)) {
        await payments.createIndex(key, { name, ...rest });
      }
    }
  },

  async down(db) {
    if (await db.listCollections({ name: 'payments' }).hasNext()) {
      await db.collection('payments').drop();
    }
  },
};
