// Database-level invariants for products. The API validates input too, but
// these hold for every writer (other services, scripts, a buggy release).
// Most importantly stock can never go negative, which is the last line of
// defence against overselling.
//
// validationLevel 'moderate': inserts and updates to already-valid
// documents are checked, while legacy documents that do not yet conform
// can still be updated (and fixed) instead of becoming read-only.
const numeric = ['double', 'int', 'long', 'decimal'];

const productSchema = {
  bsonType: 'object',
  required: ['title', 'slug', 'shopId', 'stock', 'sale_price', 'regular_price'],
  properties: {
    title: { bsonType: 'string', minLength: 1, maxLength: 200 },
    slug: { bsonType: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
    shopId: { bsonType: 'objectId' },
    stock: { bsonType: ['int', 'long'], minimum: 0 },
    sale_price: { bsonType: numeric, minimum: 0 },
    regular_price: { bsonType: numeric, minimum: 0 },
    isDeleted: { bsonType: 'bool' },
  },
};

module.exports = {
  async up(db) {
    await db.command({
      collMod: 'products',
      validator: { $jsonSchema: productSchema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  },

  async down(db) {
    await db.command({
      collMod: 'products',
      validator: {},
      validationLevel: 'off',
    });
  },
};
