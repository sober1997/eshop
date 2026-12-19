import redis from '@packages/libs/redis';
import { createCache } from '@packages/libs/redis/cache';
import { createLogger } from '@packages/libs/service/logger';
import type { Prisma } from 'prisma/generated/client';

const logger = createLogger('product-service').child({ component: 'cache' });
const onError = (err: unknown) =>
  logger.warn({ err }, 'cache unavailable, reading from MongoDB');
// CACHE_ENABLED=false sends every read to MongoDB (benchmarks/cache
// compares the two).
const enabled = process.env.CACHE_ENABLED !== 'false';

export type ProductDetail = Prisma.productsGetPayload<{
  include: { images: true; Shop: true };
}>;

// Product pages are the most-read endpoint and change rarely. Five
// minutes bounds how stale a page can be (including the shop name and
// the displayed stock: checkout checks stock against MongoDB, never the
// cache). Keyed by slug, the lookup key of GET /products/:slug.
export const productCache = createCache<ProductDetail>({
  redis,
  name: 'product',
  ttlSeconds: 300,
  negativeTtlSeconds: 30,
  onError,
  enabled,
});

// The category tree is read on every listing page and changed by admins.
export const categoriesCache = createCache<{
  categories: string[];
  subCategories: Prisma.JsonValue;
}>({ redis, name: 'categories', ttlSeconds: 3600, onError, enabled });
