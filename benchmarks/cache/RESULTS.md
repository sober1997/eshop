# Product cache benchmark: results

Script: [`run.mjs`](run.mjs). It requests product pages
(`GET /api/v1/products/:slug`) from product-service, starting with an
empty cache, and reports MongoDB reads counted by the server (the `top`
counters of the `products`, `images` and `shops` collections), throughput
and latency. The same workload runs against the same service with the
Redis cache on and with `CACHE_ENABLED=false`.

Popularity: products are shuffled once with a fixed seed, then requested
either with a Zipf distribution (s = 1: the k-th most popular product is
requested 1/k as often as the first, a common model of catalog traffic)
or uniformly. Every run uses the same sequence.

## Setup

- One laptop: Intel Core i5-1235U, 7.7 GB RAM, Windows 11. product-service
  ran on the host (Node.js 24); MongoDB (mongodb-atlas-local 8.0) and Redis
  7.4 ran in Docker Desktop on the same machine, which also ran the load
  generator. Docker's VM was short of memory during the session; expect
  noisy latencies.
- Catalog: the seeded demo data (`npm run db:seed`), 1,985 live products.
- product-service with the search indexer off and no embedding model, so
  only page reads reach MongoDB.
- Run on 2026-12-13.

## Database reads

20,000 requests, 20 concurrent clients, cold cache:

| Popularity | Cache | MongoDB reads | Reads per request | Reduction |
|---|---|---|---|---|
| Zipf (1,756 distinct products requested) | off | 60,020 | 3.00 | |
| Zipf | on | 3,561 | 0.18 | **94%** |
| Uniform (all 1,985 products) | off | 60,005 | 3.00 | |
| Uniform | on | 3,020 | 0.15 | **95%** |

Without the cache, a page costs three reads (the product, its images, its
shop). With it, each product is read once per TTL (5 minutes) and every
later request is a Redis hit.

The cache-on counts are lower than "3 reads × distinct products": when
several misses resolve in the same tick, Prisma batches their
`findUnique` calls into one query. A check with one client (no batching)
measured exactly 3.0 reads per miss (829 reads for 276 misses). Counting
every miss at 3 reads, the Zipf run would be 0.26 reads per request, a
**91%** reduction: a lower bound.

Shorter runs show the cold start: over 3,000 requests (one or five
clients), about a quarter of requests were first requests for a product,
and reads fell from 3.0 to 0.76–0.80 per request (**73–75%**).

## Response times

| Clients | Requests | Cache | Throughput | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| 1 | 3,000 | on | 33/s | **14 ms** | 89 ms | 156 ms |
| 1 | 3,000 | off | 28/s | 36 ms | 56 ms | 96 ms |
| 5 | 3,000 | on | 92/s | **30 ms** | 156 ms | 267 ms |
| 5 | 3,000 | off | 69/s | 64 ms | 122 ms | 173 ms |
| 20 | 20,000 | on, Zipf | 89/s | 130 ms | 678 ms | 1,349 ms |
| 20 | 20,000 | off, Zipf | 31/s | 495 ms | 1,560 ms | 3,445 ms |
| 20 | 20,000 | on, uniform | 98/s | 112 ms | 664 ms | 1,137 ms |
| 20 | 20,000 | off, uniform | 69/s | 259 ms | 556 ms | 795 ms |

- A cache hit is fast (median 14 ms with one client, 30 ms with five),
  and the cache raised throughput 1.2–2.9× at the same concurrency.
- The tail is slower with the cache at low concurrency: a miss costs a
  Redis lookup, the three MongoDB reads and a Redis write, so p95 with one
  client (89 ms) is above the cache-off p95 (56 ms). In these short runs a
  quarter of requests were misses.
- With 20 clients this laptop is saturated (the service, MongoDB, Redis
  and the load generator share 2 performance and 8 efficiency cores), and even cached
  medians exceed 100 ms. These are not numbers for a server.

## What the numbers support

- "The Redis cache cut product-page database reads by 91–95% (20,000
  requests from a cold cache; 73–75% over 3,000 requests)."
- "Cached product pages: median 14 ms with one client, 30 ms with five."
- Not supported here: a p95 or p99 under 100 ms under load.

## Reproduce

```sh
docker compose up -d mongodb redis
npm run db:migrate && npm run db:seed
npx nx build @eshop/product-service

# Shell 1: the service, cache on (then again with CACHE_ENABLED=false)
PORT=6013 SEARCH_INDEXER=off EMBEDDINGS_PROVIDER=none CACHE_ENABLED=true \
  node dist/apps/product-service/main.js

# Shell 2
node benchmarks/cache/run.mjs --url http://127.0.0.1:6013 --label cache-on
node benchmarks/cache/run.mjs --url http://127.0.0.1:6013 --distribution uniform
node benchmarks/cache/run.mjs --url http://127.0.0.1:6013 --requests 3000 --concurrency 1
```

Both shells need `DATABASE_URL` and `REDIS_DATABASE_URI` for the local
containers (see `.env.example`).
