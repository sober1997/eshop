import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Counter, type Registry } from 'prom-client';
import prisma from '@packages/libs/prisma';
import { createLease } from '@packages/libs/redis/lease';
import type { EmbeddingProvider } from './embeddings';

// Keeps product embeddings up to date. Creating or editing a product sets
// embeddingDue; this embeds due products in batches and clears the flag.
// Embedding happens here, in the background, never in the request: a slow
// or unavailable model must not fail a seller's edit.

type TextFields = {
  title: string;
  brand: string | null;
  category: string;
  subCategory: string;
  tags: string[];
  colors: string[];
  short_description: string;
};

// What a product is embedded as: the words a shopper would describe it by.
export const productText = (p: TextFields) =>
  [
    p.title,
    p.brand,
    `${p.category} / ${p.subCategory}`,
    p.tags.join(', '),
    p.colors.length ? `Colors: ${p.colors.join(', ')}` : '',
    p.short_description,
  ]
    .filter(Boolean)
    .join('. ');

const hashOf = (model: string, text: string) =>
  createHash('sha256').update(`${model}\n${text}`).digest('hex');

// One batch. Returns what happened, for logs and tests.
export const embedDueProducts = async (
  provider: EmbeddingProvider,
  { batch = 32, now = new Date() }: { batch?: number; now?: Date } = {}
) => {
  const due = await prisma.products.findMany({
    where: { embeddingDue: { lte: now } },
    orderBy: { embeddingDue: 'asc' },
    take: batch,
    select: {
      id: true,
      title: true,
      brand: true,
      category: true,
      subCategory: true,
      tags: true,
      colors: true,
      short_description: true,
      embeddingHash: true,
      embeddingDue: true,
    },
  });
  const texts = due.map(productText);
  const hashes = due.map((_, i) => hashOf(provider.model, texts[i]));
  // An edit that left the text as it was (price, stock) needs no model call.
  const changed = due
    .map((p, i) => i)
    .filter((i) => hashes[i] !== due[i].embeddingHash);
  const vectors = changed.length
    ? await provider.embed(changed.map((i) => texts[i]))
    : [];
  const vectorOf = new Map(changed.map((i, n) => [i, vectors[n]]));

  let embedded = 0;
  let unchanged = 0;
  let raced = 0;
  for (const [i, product] of due.entries()) {
    const vector = vectorOf.get(i);
    // Only if embeddingDue is still what was read: a product edited while
    // it was being embedded stays due and is embedded again.
    const { count } = await prisma.products.updateMany({
      where: { id: product.id, embeddingDue: product.embeddingDue },
      data: {
        embeddingDue: { unset: true },
        ...(vector && {
          embedding: vector,
          embeddingModel: provider.model,
          embeddingHash: hashes[i],
        }),
      },
    });
    if (count === 0) raced++;
    else if (vector) embedded++;
    else unchanged++;
  }
  return { due: due.length, embedded, unchanged, raced };
};

// Runs batches while products are due, then waits. One replica at a time
// (a Redis lease), so replicas do not embed the same products.
export const startSearchIndexer = ({
  provider,
  redis,
  logger,
  registry,
  intervalMs = 5_000,
}: {
  provider: EmbeddingProvider;
  redis: Redis;
  logger: Logger;
  registry: Registry;
  intervalMs?: number;
}) => {
  const lease = createLease(redis, 'lease:search-indexer', 30_000);
  const counter = new Counter({
    name: 'search_products_embedded_total',
    help: 'Products embedded by the search indexer, by outcome',
    labelNames: ['outcome'],
    registers: [registry],
  });
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;

  const tick = async () => {
    try {
      if (await lease.hold()) {
        for (;;) {
          const result = await embedDueProducts(provider);
          counter.inc({ outcome: 'embedded' }, result.embedded);
          counter.inc({ outcome: 'unchanged' }, result.unchanged);
          counter.inc({ outcome: 'raced' }, result.raced);
          if (result.embedded) logger.info(result, 'products embedded');
          if (result.due === 0 || stopped || !(await lease.hold())) break;
        }
      }
    } catch (error) {
      // The model or the database is unavailable: try again later. Search
      // keeps working (keyword fallback, or slightly stale vectors).
      logger.warn({ err: error }, 'search indexing failed; will retry');
    }
    if (!stopped) timer = setTimeout(run, intervalMs);
  };
  const run = () => {
    running = tick();
  };
  timer = setTimeout(run, 1_000);

  return {
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running; // finish the batch in progress
      await lease.release().catch(() => undefined);
    },
  };
};
