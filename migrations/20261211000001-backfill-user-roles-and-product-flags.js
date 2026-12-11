// Fields added to the Prisma schema with a default only get that default on
// new documents. Existing documents need it written explicitly, or Prisma
// fails to read them (role is required) and filters such as
// { isDeleted: false } silently skip them.
module.exports = {
  async up(db) {
    await db
      .collection('users')
      .updateMany({ role: { $exists: false } }, { $set: { role: 'customer' } });
    await db
      .collection('products')
      .updateMany(
        { isDeleted: { $exists: false } },
        { $set: { isDeleted: false } }
      );
  },

  async down(db) {
    // isDeleted is left in place: it was already part of the schema.
    await db
      .collection('users')
      .updateMany({ role: 'customer' }, { $unset: { role: '' } });
  },
};
