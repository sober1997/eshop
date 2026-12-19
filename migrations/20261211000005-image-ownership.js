// Uploaded images now record which storage backend holds them, when they
// were uploaded and what they are for (kind: 'product'), so that the
// cleanup job can delete unattached product uploads after a day through
// the right backend without touching other images such as avatars.
// Existing images were all uploaded to ImageKit; their upload time is
// taken from the ObjectId.

const { listIndexes } = require('./lib/indexes');

const indexes = [
  // DELETE /images/:id and product saves look up a shop's own uploads.
  { key: { shopId: 1, productId: 1 }, name: 'images_by_shop' },
  // Cleanup job: unattached product uploads older than a cutoff.
  {
    key: { kind: 1, productId: 1, createdAt: 1 },
    name: 'images_unattached_by_age',
  },
];

module.exports = {
  async up(db) {
    const images = db.collection('images');
    await images.updateMany(
      { storage: { $exists: false } },
      { $set: { storage: 'imagekit' } }
    );
    await images.updateMany({ createdAt: { $exists: false } }, [
      { $set: { createdAt: { $toDate: '$_id' } } },
    ]);
    await images.updateMany(
      { productId: { $exists: true, $ne: null }, kind: { $exists: false } },
      { $set: { kind: 'product' } }
    );
    for (const { key, name } of indexes) {
      await images.createIndex(key, { name });
    }
  },

  async down(db) {
    const images = db.collection('images');
    for (const { name } of indexes) {
      const exists = (await listIndexes(images)).some((i) => i.name === name);
      if (exists) await images.dropIndex(name);
    }
    await images.updateMany(
      {},
      { $unset: { storage: '', createdAt: '', kind: '' } }
    );
  },
};
