import { ObjectId, type MongoClient, type Db } from 'mongodb';
import pino from 'pino';
import { Registry } from 'prom-client';
import {
  connectMongo,
  migrate,
  startAtlasLocal,
  type StartedTestContainer,
} from '@packages/testing/containers';
import * as fixtures from '@packages/testing/fixtures';
import { hashEmbeddings, type EmbeddingProvider } from './embeddings';

// Semantic search against MongoDB with Atlas Vector Search (the
// mongodb-atlas-local image). Embeddings come from hashEmbeddings, a
// deterministic bag-of-words stand-in: the test checks the plumbing
// (indexing, vector query, filters, fallback), not the model's quality.

let atlas: StartedTestContainer;
let client: MongoClient;
let db: Db;
let prisma: typeof import('@packages/libs/prisma').default;
let indexer: typeof import('./indexer');
let createSearch: typeof import('./search.service').createSearch;

const provider = hashEmbeddings();
const logger = pino({ level: 'silent' });
const ids: Record<string, string> = {};

const until = async <T>(
  probe: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 60_000
) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
};

const product = (
  shopId: ObjectId,
  key: string,
  price: number,
  fields: Record<string, unknown>
) =>
  fixtures
    .createProduct(db, shopId, 10, price, {
      slug: key,
      embeddingDue: new Date(),
      ...fields,
    })
    .then((id) => (ids[key] = id));

beforeAll(async () => {
  const started = await startAtlasLocal();
  atlas = started.container;
  process.env.DATABASE_URL = started.url('eshop_search_test');
  process.env.LOG_LEVEL = 'silent';
  ({ client, db } = await connectMongo(process.env.DATABASE_URL));
  await migrate(db);

  prisma = (await import('@packages/libs/prisma')).default;
  indexer = await import('./indexer');
  ({ createSearch } = await import('./search.service'));

  const shopId = await fixtures.createShop(db);
  await product(shopId, 'winter-jacket', 89, {
    title: 'Waterproof winter jacket',
    tags: ['warm', 'waterproof', 'jacket'],
    short_description: 'A warm insulated jacket that keeps out rain',
  });
  await product(shopId, 'premium-jacket', 189, {
    title: 'Premium waterproof jacket',
    tags: ['warm', 'waterproof', 'jacket'],
    short_description: 'A warm jacket for mountain rain',
  });
  await product(shopId, 'old-jacket', 49, {
    title: 'Waterproof jacket',
    tags: ['warm', 'waterproof', 'jacket'],
    isDeleted: true,
  });
  await product(shopId, 'chef-knife', 40, {
    title: 'Chef kitchen knife',
    category: 'Kitchen',
    subCategory: 'Knives',
    tags: ['steel', 'knife'],
    short_description: 'A sharp steel knife',
  });
  await product(shopId, 'running-shoes', 60, {
    title: 'Running shoes',
    tags: ['running', 'shoes'],
    short_description: 'Light shoes for road running',
  });

  // The vector index is built asynchronously after the migration.
  await until(
    () => db.collection('products').listSearchIndexes().toArray(),
    (indexes) => indexes.some((i) => i.queryable)
  );
}, 300_000);

afterAll(async () => {
  await prisma?.$disconnect();
  await client?.close();
  await atlas?.stop();
});

const productDoc = (key: string) =>
  db.collection('products').findOne({ _id: new ObjectId(ids[key]) });

describe('the search indexer', () => {
  it('embeds due products and clears the queue', async () => {
    const result = await indexer.embedDueProducts(provider);
    expect(result).toEqual({ due: 5, embedded: 5, unchanged: 0, raced: 0 });

    const doc = await productDoc('winter-jacket');
    expect(doc?.embedding).toHaveLength(384);
    expect(doc?.embeddingModel).toBe(provider.model);
    expect(doc).not.toHaveProperty('embeddingDue');
    expect(await indexer.embedDueProducts(provider)).toMatchObject({ due: 0 });
  });

  it('skips the model when the text did not change', async () => {
    const embed = jest.spyOn(provider, 'embed');
    await db
      .collection('products')
      .updateOne(
        { _id: new ObjectId(ids['running-shoes']) },
        { $set: { sale_price: 55, embeddingDue: new Date() } }
      );
    expect(await indexer.embedDueProducts(provider)).toEqual({
      due: 1,
      embedded: 0,
      unchanged: 1,
      raced: 0,
    });
    expect(embed).not.toHaveBeenCalled();
    embed.mockRestore();
  });

  it('leaves a product edited during embedding in the queue', async () => {
    const collection = db.collection('products');
    const _id = new ObjectId(ids['running-shoes']);
    await collection.updateOne(
      { _id },
      { $set: { title: 'Trail running shoes', embeddingDue: new Date() } }
    );
    // The seller saves again while the model is working.
    const racing: EmbeddingProvider = {
      ...provider,
      embed: async (texts) => {
        await collection.updateOne(
          { _id },
          { $set: { embeddingDue: new Date(Date.now() + 1) } }
        );
        return provider.embed(texts);
      },
    };
    expect(await indexer.embedDueProducts(racing)).toMatchObject({
      raced: 1,
    });
    expect(await collection.findOne({ _id })).toHaveProperty('embeddingDue');

    expect(
      await indexer.embedDueProducts(provider, {
        now: new Date(Date.now() + 1_000),
      })
    ).toMatchObject({ embedded: 1, raced: 0 });
  });
});

describe('semantic search', () => {
  const newSearch = (
    options: Partial<Parameters<typeof createSearch>[0]> = {}
  ) => createSearch({ provider, logger, registry: new Registry(), ...options });

  // The search index (mongot) follows the collection asynchronously: wait
  // until every live product's embedding is searchable.
  beforeAll(async () => {
    const search = newSearch();
    await until(
      () => search.search({ q: 'jacket knife shoes', limit: 10 }),
      (r) => r.products.length === 4
    );
  });

  it('ranks by meaning and applies price phrases and filters', async () => {
    const result = await newSearch().search({
      q: 'warm waterproof jacket under $100',
      limit: 10,
    });

    expect(result.meta).toEqual({
      mode: 'semantic',
      interpreted: { text: 'warm waterproof jacket', maxPrice: 100 },
    });
    // The premium jacket is over budget and the old one is deleted.
    expect(result.products[0].slug).toBe('winter-jacket');
    expect(result.products.map((p) => p.slug)).not.toContain('premium-jacket');
    expect(result.products.map((p) => p.slug)).not.toContain('old-jacket');
    // The embedding is not sent to clients.
    expect(result.products[0]).not.toHaveProperty('embedding');
  });

  it('filters by category', async () => {
    const result = await newSearch().search({
      q: 'steel knife',
      category: ['Kitchen'],
      limit: 10,
    });
    expect(result.meta.mode).toBe('semantic');
    expect(result.products.map((p) => p.slug)).toEqual(['chef-knife']);
  });

  it('falls back to keyword search when the model fails, then stops trying', async () => {
    const embed = jest.fn().mockRejectedValue(new Error('model down'));
    const search = newSearch({ provider: { ...provider, embed } });

    const first = await search.search({ q: 'jacket', limit: 10 });
    expect(first.meta).toMatchObject({
      mode: 'keyword',
      fallbackReason: 'semantic search unavailable',
    });
    expect(first.products.map((p) => p.slug)).toEqual(
      expect.arrayContaining(['winter-jacket', 'premium-jacket'])
    );

    // The circuit is open: no second call to the failing model.
    const second = await search.search({ q: 'jacket', limit: 10 });
    expect(second.meta.fallbackReason).toBe('semantic search recently failed');
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it('gives up on a slow model after the timeout', async () => {
    const search = newSearch({
      provider: { ...provider, embed: () => new Promise(() => undefined) },
      timeoutMs: 200,
    });
    const started = Date.now();
    const result = await search.search({ q: 'jacket', limit: 10 });
    expect(result.meta.mode).toBe('keyword');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('uses keyword search without a provider', async () => {
    const result = await newSearch({ provider: undefined }).search({
      q: 'knife',
      limit: 10,
    });
    expect(result.meta.mode).toBe('keyword');
    expect(result.products.map((p) => p.slug)).toEqual(['chef-knife']);
  });
});

describe('similar products', () => {
  it('returns the nearest products, not the product itself', async () => {
    const result = await newSimilar().similar('winter-jacket', 3);
    expect(result?.mode).toBe('semantic');
    const slugs = result?.products.map((p) => p.slug);
    expect(slugs?.[0]).toBe('premium-jacket');
    expect(slugs).not.toContain('winter-jacket');
    expect(slugs).not.toContain('old-jacket');
  });

  it('returns null for an unknown product', async () => {
    expect(await newSimilar().similar('nope', 3)).toBeNull();
  });
});

function newSimilar() {
  return createSearch({ provider, logger, registry: new Registry() });
}
