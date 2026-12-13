# WebSocket load test: results

Script: [`load.mjs`](load.mjs). It opens authenticated vendor connections to
realtime-service, holds them, then publishes `ShopStatsUpdated` events to
Kafka and measures, for every connected vendor of the event's shop, the time
from the Kafka produce to the message arriving in the client:

```
Kafka -> realtime consumer -> Redis adapter -> Socket.IO -> client
```

## Setup

- One laptop: Intel Core i5-1235U, 7.7 GB RAM, Windows 11. The services,
  the Docker stack (Kafka, Redis, MongoDB) and the load generator all ran on
  it, so they competed for the same CPU.
- 50 seeded shops (`npm run db:seed`); connections spread evenly, so each
  event reaches 20 clients.
- Ramp: 250 new connections per second, then 10 s holding every
  connection, then 100 events, one every 100 ms.
- Run on 2026-12-13.

## Results

| Run | Connections established | Dropped while held | Deliveries | Latency p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|---|
| 2 replicas (6008, 6018), clients split between them | 1,000 / 1,000 | 0 | 2,000 / 2,000 | 19 ms | 35 ms | 60 ms | 115 ms |
| Through the API gateway (1 replica behind it) | 1,000 / 1,000 | 0 | 2,000 / 2,000 | 16 ms | 32 ms | 38 ms | 79 ms |

In the two-replica run, each event was consumed by one replica and reached
the clients on both through the Redis adapter: every one of the 2,000
deliveries arrived, all under one second.

Connection setup was slower: while 250 connections per second were opening,
the handshake took 2.3 s at the median (p95 2.8 s) with two replicas and
2.0 s (p95 2.2 s) through the gateway. Each handshake verifies the JWT and
reads the session state from Redis, and the load generator was opening
connections on the same CPU. That is the time to connect during a burst,
not the time to receive an update.

Memory: each replica used about 85 MB resident after the run.

## End to end, with a real order

`load.mjs` measures the push path from Kafka. Separately, a live run
through the gateway (checkout, then payment with a Stripe test card, with a
vendor and a customer connected) measured:

| From | To | Time |
|---|---|---|
| Checkout response | vendor receives the new order | 0.41 s |
| Checkout response | vendor receives updated daily totals | 0.76 s |
| Card confirmed at Stripe | customer receives `PAID` | 1.8 s |
| Card confirmed at Stripe | vendor receives updated revenue | 1.9 s |

The payment path includes Stripe delivering the webhook (through the
Stripe CLI locally), then two outbox-to-Kafka hops (payment-service, then
order-service) before realtime-service pushes.

## Reproduce

```sh
npm run infra:up && npm run db:migrate && npm run db:seed
# start realtime-service (and the gateway for the gateway run), then:
TARGETS=http://127.0.0.1:6008,http://127.0.0.1:6018 CONNECTIONS=1000 \
  node --no-warnings benchmarks/websocket/load.mjs
```

The script needs `ACCESS_TOKEN_SECRET`, `DATABASE_URL` and `KAFKA_BROKER`
(the same values as the services). It mints access tokens for the seeded
vendors, so use it only against a local or test stack.
