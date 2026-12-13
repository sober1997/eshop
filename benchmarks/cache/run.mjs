// Product-page cache benchmark: how many MongoDB reads the Redis cache
// saves on GET /api/v1/products/:slug, and the response times.
//
// Run it twice against the same product-service, once with the cache and
// once without (CACHE_ENABLED=false), and compare. See RESULTS.md.
//
//   node benchmarks/cache/run.mjs --label cache-on
//   node benchmarks/cache/run.mjs --label cache-off --distribution uniform
//
// Options (defaults in brackets):
//   --url           the API base [http://127.0.0.1:6003]
//   --requests      total requests [20000]
//   --concurrency   requests in flight [20]
//   --distribution  zipf | uniform: which products are requested [zipf]
//   --zipf-s        Zipf exponent; 1.0 means the k-th most popular product
//                   is requested 1/k as often as the first [1.0]
//   --label         a name for this run in the output
//
// MongoDB reads are counted on the server over the run (per-collection
// counters for products, images and shops), so they include every read
// the page needs, not only what the cache reports. The product cache is
// emptied first, so every run starts cold. Needs DATABASE_URL and
// REDIS_DATABASE_URI pointing at the same MongoDB and Redis as the service.
import { MongoClient } from 'mongodb';
import Redis from 'ioredis';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const baseUrl = option('url', 'http://127.0.0.1:6003');
const total = Number(option('requests', 20000));
const concurrency = Number(option('concurrency', 20));
const distribution = option('distribution', 'zipf');
const zipfS = Number(option('zipf-s', 1.0));
const label = option('label', distribution);

const { DATABASE_URL, REDIS_DATABASE_URI } = process.env;
if (!DATABASE_URL || !REDIS_DATABASE_URI) {
  console.error('Set DATABASE_URL and REDIS_DATABASE_URI');
  process.exit(1);
}

// Seeded PRNG (mulberry32), so every run requests the same sequence.
let state = 0xcac4e;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const mongo = new MongoClient(DATABASE_URL);
const redis = new Redis(REDIS_DATABASE_URI);

// Reads of the collections a product page is built from, counted by the
// server (the `top` command: finds under "queries", aggregations under
// "commands"). Other services' polling (outbox relays, jobs) touches
// other collections and is left out.
const PAGE_COLLECTIONS = ['products', 'images', 'shops'];
const readCounters = async () => {
  const { totals } = await mongo.db('admin').command({ top: 1 });
  const database = mongo.db().databaseName;
  return PAGE_COLLECTIONS.reduce((sum, name) => {
    const ns = totals[`${database}.${name}`];
    return sum + (ns ? ns.queries.count + ns.commands.count : 0);
  }, 0);
};

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

try {
  await mongo.connect();
  // Live products in a fixed order; popularity follows this order.
  const slugs = (
    await mongo
      .db()
      .collection('products')
      .find({ isDeleted: false }, { projection: { slug: 1 } })
      .sort({ _id: 1 })
      .toArray()
  ).map((p) => p.slug);
  if (slugs.length === 0) throw new Error('No products: run npm run db:seed');

  // Shuffle once so popularity is unrelated to creation order.
  for (let i = slugs.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [slugs[i], slugs[j]] = [slugs[j], slugs[i]];
  }
  const weights = slugs.map((_, k) =>
    distribution === 'zipf' ? 1 / (k + 1) ** zipfS : 1
  );
  const cumulative = [];
  weights.reduce((sum, w, i) => (cumulative[i] = sum + w), 0);
  const totalWeight = cumulative.at(-1);
  const pick = () => {
    const r = random() * totalWeight;
    let lo = 0;
    let hi = cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    return slugs[lo];
  };
  const sequence = Array.from({ length: total }, pick);
  const distinct = new Set(sequence).size;

  // Start cold.
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'cache:product:*', 'COUNT', 1000);
    if (keys.length) await redis.del(...keys);
    cursor = next;
  } while (cursor !== '0');

  // Warm the HTTP connection pool, outside the measurement.
  await fetch(`${baseUrl}/healthz`);

  const readsBefore = await readCounters();
  const latencies = [];
  let errors = 0;
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < sequence.length) {
        const slug = sequence[next++];
        const t0 = performance.now();
        const res = await fetch(
          `${baseUrl}/api/v1/products/${encodeURIComponent(slug)}`
        ).catch(() => null);
        if (!res || !res.ok) errors++;
        await res?.arrayBuffer();
        latencies.push(performance.now() - t0);
      }
    })
  );
  const seconds = (performance.now() - started) / 1000;
  const reads = (await readCounters()) - readsBefore;

  latencies.sort((a, b) => a - b);
  const result = {
    label,
    distribution: distribution === 'zipf' ? `zipf s=${zipfS}` : 'uniform',
    products: slugs.length,
    requests: total,
    distinctProductsRequested: distinct,
    concurrency,
    errors,
    mongoReads: reads,
    mongoReadsPerRequest: +(reads / total).toFixed(3),
    throughputRps: Math.round(total / seconds),
    latencyMs: {
      p50: +percentile(latencies, 50).toFixed(1),
      p95: +percentile(latencies, 95).toFixed(1),
      p99: +percentile(latencies, 99).toFixed(1),
      max: +latencies.at(-1).toFixed(1),
    },
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  await mongo.close();
  redis.disconnect();
}
