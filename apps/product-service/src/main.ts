import { z } from 'zod';
import {
  httpEnv,
  jwtEnv,
  kafkaEnv,
  loadEnv,
  mongoEnv,
  redisEnv,
} from '@packages/libs/config';
import { topics } from '@packages/libs/events';
import { createProducer, keepConsumerRunning } from '@packages/libs/kafka';
import prisma from '@packages/libs/prisma';
import redis from '@packages/libs/redis';
import {
  createServiceApp,
  finishServiceApp,
  startServer,
} from '@packages/libs/service/app';
import { cacheRequests } from '@packages/libs/redis/cache';
import { api, router } from './routes';
import { buildOpenApi, serveDocs } from '@packages/libs/service/api';
import { scheduleCleanup } from './jobs/cleanup.job';
import { storages } from './services/storage';
import {
  CONSUMER,
  createInventoryHandlers,
} from './inventory/inventory.handlers';
import {
  cachedEmbeddings,
  localEmbeddings,
  openAiCompatibleEmbeddings,
  type EmbeddingProvider,
} from './search/embeddings';
import { createSearch } from './search/search.service';
import { startSearchIndexer } from './search/indexer';
import { useSearch } from './controllers/search.controller';

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  ...redisEnv,
  ...kafkaEnv,
  PORT: z.coerce.number().int().default(6003),
  // Vendors are alerted when a sale leaves this many units or fewer.
  LOW_STOCK_THRESHOLD: z.coerce.number().int().min(0).default(5),
  // Semantic search. local: all-MiniLM-L6-v2 in-process (free, no key).
  // openai: any OpenAI-compatible embeddings API. none: keyword search only.
  EMBEDDINGS_PROVIDER: z.enum(['local', 'openai', 'none']).default('local'),
  EMBEDDINGS_CACHE_DIR: z.string().default('.cache/models'),
  EMBEDDINGS_API_URL: z.string().url().default('https://api.openai.com/v1'),
  EMBEDDINGS_API_KEY: z.string().optional(),
  EMBEDDINGS_MODEL: z.string().default('text-embedding-3-small'),
  // off: this replica serves searches but does not embed products.
  SEARCH_INDEXER: z.enum(['on', 'off']).default('on'),
});

const { app, logger, registry } = createServiceApp({
  service: 'product-service',
  corsOrigins: config.CORS_ORIGINS,
  readinessChecks: {
    mongodb: () => prisma.$runCommandRaw({ ping: 1 }),
    // Not Kafka: the catalog must stay up when Kafka is down. The
    // inventory consumer's health shows in kafka_messages_total and logs.
    redis: () => redis.ping(),
  },
});

registry.registerMetric(cacheRequests);

app.get('/', (_req, res) => {
  res.send({ message: 'Hello Product API' });
});

serveDocs(
  app,
  buildOpenApi(api, {
    title: 'eshop catalog API',
    version: '1.0.0',
    description: 'Products, categories, shops, images and discount codes.',
    basePath: '/api/v1',
    tags: [
      {
        name: 'Catalog',
        description: 'Public product listing, search and details',
      },
      { name: 'Products', description: 'Creating and changing products' },
      { name: 'Images', description: 'Product image uploads' },
      { name: 'Shops' },
      { name: 'Seller', description: "The signed-in seller's own data" },
      { name: 'Admin' },
    ],
  })
);

const embeddingProvider = ((): EmbeddingProvider | undefined => {
  switch (config.EMBEDDINGS_PROVIDER) {
    case 'local':
      return localEmbeddings({ cacheDir: config.EMBEDDINGS_CACHE_DIR });
    case 'openai':
      return openAiCompatibleEmbeddings({
        baseUrl: config.EMBEDDINGS_API_URL,
        apiKey: config.EMBEDDINGS_API_KEY,
        model: config.EMBEDDINGS_MODEL,
      });
    case 'none':
      return undefined;
  }
})();
useSearch(
  createSearch({
    // Query embeddings are cached in Redis; product embeddings live on the
    // product documents.
    provider: embeddingProvider && cachedEmbeddings(embeddingProvider, redis),
    logger,
    registry,
  })
);

app.use('/api/v1', router);

finishServiceApp(app);

logger.info({ storage: storages.primary.name }, 'image storage configured');
const cleanup = scheduleCleanup(logger);

// Follow-up work on order events: evict cached pages whose stock changed,
// alert vendors about low stock, count sales.
const producer = createProducer();
const inventory = keepConsumerRunning({
  groupId: CONSUMER,
  topics: [topics.orders],
  handlers: createInventoryHandlers({
    producer,
    redis,
    lowStockThreshold: config.LOW_STOCK_THRESHOLD,
  }),
  producer,
  logger,
  registry,
});

// Embeds new and changed products in the background (one replica at a
// time, through a Redis lease).
const indexer =
  embeddingProvider && config.SEARCH_INDEXER === 'on'
    ? startSearchIndexer({ provider: embeddingProvider, redis, logger, registry })
    : undefined;
logger.info(
  { embeddings: embeddingProvider?.model ?? 'none', indexer: Boolean(indexer) },
  'search configured'
);

startServer(app, {
  port: config.PORT,
  host: config.HOST,
  logger,
  onShutdown: async () => {
    cleanup.stop();
    await indexer?.stop();
    await inventory.stop();
    await producer.disconnect();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  },
});
