import type { Logger } from 'pino';
import { Counter, Histogram, type Registry } from 'prom-client';
import prisma from '@packages/libs/prisma';
import type { Prisma } from 'prisma/generated/client';
import {
  buildListPipeline,
  orderByIds,
  readFacet,
} from '../services/catalog-query';
import type { EmbeddingProvider } from './embeddings';
import { parseQuery, type ParsedQuery } from './query';

export const VECTOR_INDEX = 'product_embedding';
const listInclude = { images: true, Shop: true } as const;

export type SearchInput = {
  q: string;
  category?: string[];
  minPrice?: number;
  maxPrice?: number;
  limit: number;
};

export type SearchMode = 'semantic' | 'keyword';

const withTimeout = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
    ),
  ]);

const loadProducts = async (ids: string[]) =>
  orderByIds(
    ids,
    await prisma.products.findMany({
      where: { id: { in: ids } },
      include: listInclude,
    })
  );

const idsOf = (raw: unknown) =>
  (raw as { _id: { $oid: string } | string }[]).map(({ _id }) =>
    typeof _id === 'string' ? _id : _id.$oid
  );

// Semantic search with a fallback. The query is embedded and matched
// against product embeddings with MongoDB Atlas Vector Search, filtered by
// category and price. If the embedding model or the vector index is
// unavailable (or slow), the same search runs as a keyword ($text) search,
// and the response says which mode answered. After a failure the semantic
// path is skipped for a while (a simple circuit breaker), so an outage
// does not add a timeout to every search.
export const createSearch = ({
  provider,
  logger,
  registry,
  timeoutMs = 1_500,
  breakerMs = 30_000,
}: {
  provider?: EmbeddingProvider;
  logger: Logger;
  registry: Registry;
  timeoutMs?: number;
  breakerMs?: number;
}) => {
  let semanticOffUntil = 0;
  const searches = new Counter({
    name: 'search_requests_total',
    help: 'Product searches by the mode that answered',
    labelNames: ['mode'],
    registers: [registry],
  });
  const latency = new Histogram({
    name: 'search_duration_seconds',
    help: 'Product search time by mode',
    labelNames: ['mode'],
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [registry],
  });

  const filterOf = (input: SearchInput, parsed: ParsedQuery) => {
    const minPrice = input.minPrice ?? parsed.minPrice;
    const maxPrice = input.maxPrice ?? parsed.maxPrice;
    return {
      isDeleted: false,
      status: 'Active',
      ...(input.category?.length && { category: { $in: input.category } }),
      ...((minPrice !== undefined || maxPrice !== undefined) && {
        sale_price: {
          ...(minPrice !== undefined && { $gte: minPrice }),
          ...(maxPrice !== undefined && { $lte: maxPrice }),
        },
      }),
    };
  };

  const semantic = async (input: SearchInput, parsed: ParsedQuery) => {
    if (!provider) throw new Error('no embedding provider configured');
    const [vector] = await withTimeout(
      provider.embed([parsed.text]),
      timeoutMs
    );
    const raw = await prisma.products.aggregateRaw({
      pipeline: [
        {
          $vectorSearch: {
            index: VECTOR_INDEX,
            path: 'embedding',
            queryVector: vector,
            // Approximate search: look at more candidates than returned,
            // for recall.
            numCandidates: Math.max(100, input.limit * 20),
            limit: input.limit,
            filter: filterOf(input, parsed),
          },
        },
        { $project: { _id: 1 } },
      ],
    });
    return loadProducts(idsOf(raw));
  };

  const keyword = async (input: SearchInput, parsed: ParsedQuery) => {
    const filter = filterOf(input, parsed);
    const raw = await prisma.products.aggregateRaw({
      pipeline: buildListPipeline(
        {
          q: parsed.text || undefined,
          category: input.category,
          minPrice: filter.sale_price?.$gte,
          maxPrice: filter.sale_price?.$lte,
        },
        undefined,
        1,
        input.limit
      ) as Prisma.InputJsonValue[],
    });
    return loadProducts(readFacet(raw).ids);
  };

  const search = async (input: SearchInput) => {
    const started = performance.now();
    const parsed = parseQuery(input.q);
    let mode: SearchMode = 'semantic';
    let fallbackReason: string | undefined;
    let products;

    if (!parsed.text) {
      // Only filters ("under $50"): nothing to rank by meaning.
      mode = 'keyword';
      fallbackReason = 'no search text';
    } else if (Date.now() < semanticOffUntil) {
      mode = 'keyword';
      fallbackReason = 'semantic search recently failed';
    }
    if (mode === 'semantic') {
      try {
        products = await semantic(input, parsed);
      } catch (error) {
        semanticOffUntil = Date.now() + breakerMs;
        logger.warn(
          { err: error },
          'semantic search failed; using keyword search'
        );
        mode = 'keyword';
        fallbackReason = 'semantic search unavailable';
      }
    }
    products ??= await keyword(input, parsed);

    searches.inc({ mode });
    latency.observe({ mode }, (performance.now() - started) / 1000);
    return {
      products,
      meta: {
        mode,
        ...(fallbackReason && { fallbackReason }),
        interpreted: parsed,
      },
    };
  };

  // Products whose embedding is closest to this one's, excluding itself.
  // Falls back to the best sellers of its category.
  const similar = async (slug: string, limit: number) => {
    const product = await prisma.products.findUnique({
      where: { slug },
      select: { id: true, category: true, embedding: true, isDeleted: true },
    });
    if (!product || product.isDeleted) return null;
    if (product.embedding.length && Date.now() >= semanticOffUntil) {
      try {
        const raw = await prisma.products.aggregateRaw({
          pipeline: [
            {
              $vectorSearch: {
                index: VECTOR_INDEX,
                path: 'embedding',
                queryVector: product.embedding,
                numCandidates: Math.max(100, limit * 20),
                limit: limit + 1,
                filter: { isDeleted: false, status: 'Active' },
              },
            },
            { $project: { _id: 1 } },
          ],
        });
        const ids = idsOf(raw).filter((id) => id !== product.id);
        return {
          products: await loadProducts(ids.slice(0, limit)),
          mode: 'semantic' as SearchMode,
        };
      } catch (error) {
        logger.warn({ err: error }, 'similar products: vector search failed');
      }
    }
    const rows = await prisma.products.findMany({
      where: {
        category: product.category,
        isDeleted: false,
        id: { not: product.id },
      },
      orderBy: { totalSales: 'desc' },
      take: limit,
      include: listInclude,
    });
    return { products: rows, mode: 'keyword' as SearchMode };
  };

  return { search, similar };
};
