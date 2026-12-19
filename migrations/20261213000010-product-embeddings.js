// Semantic product search: every live product is queued for embedding,
// and a vector search index is created over the embeddings.
//
// The vector index needs Atlas Search: MongoDB Atlas, or the
// mongodb-atlas-local image used by docker compose. On a MongoDB without
// it, the index is skipped and search falls back to keyword search.

const { listIndexes } = require('./lib/indexes');

const VECTOR_INDEX = 'product_embedding';
// all-MiniLM-L6-v2, the default local model. A model with other dimensions
// needs a new index (and a re-embedding of every product).
const DIMENSIONS = 384;

const vectorIndex = {
  name: VECTOR_INDEX,
  type: 'vectorSearch',
  definition: {
    fields: [
      {
        type: 'vector',
        path: 'embedding',
        numDimensions: DIMENSIONS,
        similarity: 'cosine',
      },
      // Fields a vector query can filter on before ranking.
      { type: 'filter', path: 'isDeleted' },
      { type: 'filter', path: 'status' },
      { type: 'filter', path: 'category' },
      { type: 'filter', path: 'sale_price' },
      { type: 'filter', path: 'shopId' },
    ],
  },
};

const searchUnavailable = (error) =>
  // 31082: SearchNotEnabled; 59 / 115: command not found / not supported.
  [31082, 59, 115].includes(error.code) ||
  /search|not supported|no such command/i.test(error.message);

module.exports = {
  async up(db) {
    const products = db.collection('products');
    await products.updateMany(
      { isDeleted: false, embeddingDue: { $exists: false } },
      { $set: { embeddingDue: new Date() } }
    );

    // The indexer's queue: products whose text changed since embedding.
    const existing = (await listIndexes(products)).map((i) => i.name);
    if (!existing.includes('products_embedding_due')) {
      await products.createIndex(
        { embeddingDue: 1 },
        {
          name: 'products_embedding_due',
          partialFilterExpression: { embeddingDue: { $exists: true } },
        }
      );
    }

    try {
      const indexes = await products.listSearchIndexes(VECTOR_INDEX).toArray();
      if (!indexes.length) await products.createSearchIndex(vectorIndex);
    } catch (error) {
      if (!searchUnavailable(error)) throw error;
      console.warn(
        `Vector search is not available on this MongoDB (${error.message}); ` +
          'semantic search will fall back to keyword search.'
      );
    }
  },

  async down(db) {
    const products = db.collection('products');
    try {
      const indexes = await products.listSearchIndexes(VECTOR_INDEX).toArray();
      if (indexes.length) await products.dropSearchIndex(VECTOR_INDEX);
    } catch (error) {
      if (!searchUnavailable(error)) throw error;
    }
    if (
      (await listIndexes(products)).some(
        (i) => i.name === 'products_embedding_due'
      )
    ) {
      await products.dropIndex('products_embedding_due');
    }
    await products.updateMany(
      {},
      {
        $unset: {
          embedding: '',
          embeddingModel: '',
          embeddingHash: '',
          embeddingDue: '',
        },
      }
    );
  },
};
