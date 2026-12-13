// WebSocket load test for realtime-service.
//
// Opens CONNECTIONS authenticated vendor connections (spread over the
// seeded shops and over TARGETS, which may be several realtime replicas or
// the gateway), holds them, then publishes EVENTS ShopStatsUpdated events
// to Kafka and measures how long each takes to reach every connected
// vendor of that shop:
//
//   Kafka produce -> realtime consumer -> Redis adapter -> socket -> client
//
// Prerequisites: the docker compose stack, `npm run db:seed` (the vendors
// and shops), and realtime-service running. Run on the same machine as the
// services: latency is computed from one clock.
//
//   TARGETS=http://127.0.0.1:6008,http://127.0.0.1:6018 \
//   CONNECTIONS=1000 node benchmarks/websocket/load.mjs
//
// Tokens are minted with ACCESS_TOKEN_SECRET for the seeded vendors, the
// same claims a login issues, so the test measures the realtime path
// rather than 1,000 bcrypt logins. Use only against a local or test stack.
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Kafka, logLevel } from 'kafkajs';
import { MongoClient } from 'mongodb';
import { io } from 'socket.io-client';

const env = (name, fallback) => process.env[name] ?? fallback;
process.env.KAFKAJS_NO_PARTITIONER_WARNING = '1';
const TARGETS = env('TARGETS', 'http://127.0.0.1:8080').split(',');
const CONNECTIONS = Number(env('CONNECTIONS', 1000));
// New connections per second while ramping up.
const RAMP_PER_SECOND = Number(env('RAMP_PER_SECOND', 250));
const EVENTS = Number(env('EVENTS', 100));
const EVENT_INTERVAL_MS = Number(env('EVENT_INTERVAL_MS', 100));
// How long to keep every connection open after the ramp, before events.
const HOLD_MS = Number(env('HOLD_MS', 10_000));
const SECRET = process.env.ACCESS_TOKEN_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;
const BROKERS = env('KAFKA_BROKER', 'localhost:9092').split(',');
if (!SECRET || !DATABASE_URL) {
  console.error('ACCESS_TOKEN_SECRET and DATABASE_URL are required');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const percentile = (sorted, p) =>
  sorted.length
    ? sorted[
        Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
      ]
    : NaN;
const summary = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return {
    count: s.length,
    p50: percentile(s, 50),
    p95: percentile(s, 95),
    p99: percentile(s, 99),
    max: s.at(-1),
  };
};

// Vendors with a shop, from the seeded data.
const mongo = new MongoClient(DATABASE_URL);
await mongo.connect();
const vendors = await mongo
  .db()
  .collection('shops')
  .find({}, { projection: { _id: 1, sellerId: 1 } })
  .limit(50)
  .toArray();
await mongo.close();
if (!vendors.length) throw new Error('no shops: run npm run db:seed first');

const tokenFor = (sellerId) =>
  jwt.sign(
    {
      sub: String(sellerId),
      role: 'seller',
      sid: randomUUID(),
      iatMs: Date.now(),
    },
    SECRET,
    { algorithm: 'HS256', expiresIn: 15 * 60 }
  );

// --- Connect -----------------------------------------------------------
const clients = [];
const connectTimes = [];
const failures = new Map();
let disconnects = 0;
const received = new Map(); // event index -> receive latencies (ms)

const open = (i) =>
  new Promise((resolve) => {
    const vendor = vendors[i % vendors.length];
    const started = performance.now();
    const socket = io(TARGETS[i % TARGETS.length], {
      auth: { token: tokenFor(vendor.sellerId) },
      transports: ['websocket'],
      reconnection: false,
      timeout: 20_000,
    });
    const client = { socket, shopId: String(vendor._id), ready: false };
    socket.once('ready', () => {
      client.ready = true;
      connectTimes.push(performance.now() - started);
      resolve();
    });
    socket.once('connect_error', (error) => {
      const key = error.message;
      failures.set(key, (failures.get(key) ?? 0) + 1);
      resolve();
    });
    socket.on('disconnect', () => {
      if (client.ready) disconnects++;
    });
    socket.on('shop:stats', (stats) => {
      const [tag, index, sentAt] = String(stats.day).split(':');
      if (tag !== 'bench') return;
      const list = received.get(Number(index)) ?? [];
      list.push(Date.now() - Number(sentAt));
      received.set(Number(index), list);
    });
    clients.push(client);
  });

console.log(
  `opening ${CONNECTIONS} connections to ${TARGETS.join(', ')} ` +
    `(${vendors.length} shops, ${RAMP_PER_SECOND}/s)`
);
const rampStarted = Date.now();
const pending = [];
for (let i = 0; i < CONNECTIONS; i++) {
  pending.push(open(i));
  if ((i + 1) % RAMP_PER_SECOND === 0) await sleep(1000);
}
await Promise.all(pending);
const connected = clients.filter((c) => c.ready).length;
console.log(
  `connected ${connected}/${CONNECTIONS} in ${
    Date.now() - rampStarted
  } ms; holding ${HOLD_MS} ms`
);
await sleep(HOLD_MS);
const stillOpen = clients.filter((c) => c.ready && c.socket.connected).length;

// --- Publish and measure ----------------------------------------------
const kafka = new Kafka({
  clientId: 'ws-bench',
  brokers: BROKERS,
  logLevel: logLevel.WARN,
});
const producer = kafka.producer();
await producer.connect();
const expected = new Map(); // event index -> connected clients of that shop
for (let i = 0; i < EVENTS; i++) {
  const vendor = vendors[i % vendors.length];
  const shopId = String(vendor._id);
  expected.set(
    i,
    clients.filter((c) => c.shopId === shopId && c.socket.connected).length
  );
  const sentAt = Date.now();
  const event = {
    id: randomUUID(),
    type: 'ShopStatsUpdated',
    version: 1,
    occurredAt: new Date(sentAt).toISOString(),
    data: {
      shopId,
      // Not a real day: carries the event index and send time.
      day: `bench:${i}:${sentAt}`,
      ordersPlaced: 0,
      unitsOrdered: 0,
      grossCents: 0,
      ordersPaid: 0,
      revenueCents: 0,
      ordersCancelled: 0,
      cause: { eventId: 'bench', type: 'Benchmark', orderId: '' },
    },
  };
  await producer.send({
    topic: 'analytics-events',
    messages: [
      {
        key: shopId,
        value: JSON.stringify(event),
        headers: { 'event-type': 'ShopStatsUpdated' },
      },
    ],
  });
  await sleep(EVENT_INTERVAL_MS);
}
await producer.disconnect();
// Let the last deliveries arrive.
await sleep(5_000);

const latencies = [...received.values()].flat();
const expectedTotal = [...expected.values()].reduce((a, b) => a + b, 0);
const result = {
  targets: TARGETS,
  connections: {
    attempted: CONNECTIONS,
    established: connected,
    openAfterHold: stillOpen,
    droppedDuringTest: disconnects,
    failures: Object.fromEntries(failures),
    connectMs: summary(connectTimes),
  },
  delivery: {
    events: EVENTS,
    expectedDeliveries: expectedTotal,
    deliveries: latencies.length,
    latencyMs: summary(latencies),
    underOneSecond: latencies.filter((l) => l < 1000).length,
  },
};
console.log(JSON.stringify(result, null, 2));
for (const c of clients) c.socket.close();
process.exit(0);
