// Queues products for (re-)embedding by the search indexer in
// product-service, which picks them up within seconds.
//
//   npm run search:reindex               products never embedded, or embedded
//                                        by another model than --model
//   npm run search:reindex -- --all      every live product
//
// Use --all after changing how a product is turned into text (productText),
// or after switching EMBEDDINGS_PROVIDER: vectors from different models
// cannot be compared, so the whole catalog must move to the new model.
import { MongoClient } from 'mongodb';

const args = process.argv.slice(2);
const all = args.includes('--all');
const modelArg = args.indexOf('--model');
const model =
  modelArg === -1 ? 'Xenova/all-MiniLM-L6-v2' : String(args[modelArg + 1]);

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL');
  process.exit(1);
}

const client = new MongoClient(url);
try {
  await client.connect();
  const products = client.db().collection('products');
  const filter = {
    isDeleted: false,
    ...(!all && { embeddingModel: { $ne: model } }),
  };
  const { modifiedCount } = await products.updateMany(filter, {
    $set: { embeddingDue: new Date() },
  });
  // Clearing the hash forces a model call even if the text is unchanged.
  if (all) await products.updateMany(filter, { $unset: { embeddingHash: '' } });
  console.log(
    `queued ${modifiedCount} products for embedding` +
      (all ? '' : ` (missing or not by ${model})`)
  );
} finally {
  await client.close();
}
