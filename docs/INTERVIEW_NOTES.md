# Interview notes

Questions an interviewer is likely to ask about this project, with short
answers grounded in the code. File references point at where to look.

## Correctness

### 1. How do you prevent overselling?

The stock decrement is conditional: `{ _id, stock: { $gte: qty } }` with
`$inc: { stock: -qty }`. MongoDB applies writes to one document
atomically and one after another, so when two buyers race for the last
unit, the second update matches nothing and that checkout fails with "not
enough stock". There is no read-then-write window. All of an order's
decrements, the order, its per-vendor shop orders and the `OrderPlaced`
event are in one multi-document transaction, so a three-product order
either reserves all three or none. A `$jsonSchema` validator rejects
negative stock as a last line of defence. A Testcontainers test fires
concurrent checkouts for more units than exist and asserts that exactly
the available stock was sold.
`apps/order-service/src/orders/checkout.service.ts`, `checkout.int.spec.ts`.

### 2. Why not optimistic locking or a Redis counter?

Optimistic locking (`version` field) is also correct, but under
contention every loser re-reads and retries; the conditional `$inc`
encodes the business rule ("enough stock") directly, so there is nothing
to retry. A Redis `DECRBY` is faster but splits stock across two stores
that then have to be reconciled (what if Redis decremented and the order
insert failed?). At this scale MongoDB's atomic update is fast enough and
keeps one source of truth.

### 3. What happens if the client times out and retries the checkout?

It sends the same `Idempotency-Key`. The middleware keeps the key's state
in Redis: a retry of a finished request gets the stored response, a retry
while the first is still running gets 409, and the same key with a
different body gets 422. Redis is not the guarantee: the order has a
unique index on `(userId, idempotencyKey)`, so even if Redis lost the key,
the second insert fails and the existing order is returned. Payments use
the same pattern plus a Stripe idempotency key (`order-<id>-payment`).
`packages/middleware/idempotency.ts`.

### 4. What if Kafka is down when an order is placed?

Checkout does not talk to Kafka. The `OrderPlaced` event is written to
the `outbox_events` collection in the same transaction as the order, so
the order succeeds and the event waits. The relay keeps retrying; when
Kafka is back, it publishes the backlog in order. order-service's
readiness check deliberately excludes Kafka so it keeps taking orders.
The cost is latency for the follow-up work (emails, vendor dashboard),
not lost events. `packages/libs/kafka/outbox.ts`.

### 5. Why the outbox pattern? Why not publish after the commit?

Writing to MongoDB and then to Kafka is a dual write: a crash between the
two leaves an order without its event, or an event for an order that was
rolled back. The outbox makes the event part of the database transaction,
and the relay turns it into at-least-once publishing. Change streams or
Debezium could replace the polling relay; polling was simpler to run and
test, and its lag is visible in the `outbox_oldest_pending_age_seconds`
metric.

### 6. At-least-once means duplicates. How do consumers cope?

Every event has a UUID. A consumer that changes the database records
`(consumer, eventId)` in `processed_events` (unique index) in the same
transaction as the change, so a redelivered event is a no-op: effectively
exactly-once for database effects. For external effects (sending an
email) the effect happens first and is recorded after; a crash in between
sends one duplicate email, a deliberate trade-off (the alternative is
possibly never sending it). Stripe calls are safe to repeat thanks to
their idempotency keys. `packages/libs/kafka/dedupe.ts`.

### 7. What happens to a message that always fails?

It is retried in place with exponential backoff (5 attempts, up to 2 s
apart), then published to `<topic>.dlq` with the error and its origin in
headers, and its offset is committed, so one bad message does not block
the partition behind it. If even the DLQ publish fails, the offset is not
committed: duplicate processing is preferred to losing the message.
`npm run kafka:replay-dlq` re-publishes dead letters after a fix.
`packages/libs/kafka/consumer.ts`.

### 8. How do you keep one order's events in order?

The Kafka message key is the order ID, so all of an order's events go to
the same partition and are consumed in order by one consumer of each
group. The relay publishes the outbox in creation order. State
transitions are also conditional updates (`status: PENDING → PAID` only
if still `PENDING`), so even an out-of-order or late event cannot move an
order backwards.

### 9. A customer pays just as the order times out. What happens?

Both the timeout job and the payment handler do conditional updates on
`status: 'PENDING'`; MongoDB applies one first, the other matches nothing.
If the cancellation won, the payment handler emits `OrderPaymentRejected`
and payment-service refunds the charge. Money is never kept for an
order that will not be fulfilled, and stock is released only once.
`apps/order-service/src/orders/lifecycle.service.ts`.

### 10. How are Stripe webhooks secured and made idempotent?

The signature (`Stripe-Signature`) is verified on the raw request body
with the webhook secret; the route is mounted before the JSON parser so
the bytes are untouched. A forged or modified payload gets 400. Stripe
retries deliveries, so the handler applies an event only through a
conditional status update and records it, and a repeat is acknowledged
without effect. `apps/payment-service/src/app.ts`, `payments.service.ts`.

## Design

### 11. How does multi-vendor payment routing work?

Stripe Connect with separate charges and transfers: the platform charges
the customer once per order, and when the order is paid, payment-service
transfers each vendor's share, less the platform fee (`PLATFORM_FEE_BPS`,
10% by default), to their connected account, linked to the charge with
`source_transaction` so a transfer never outruns the funds. Destination
charges were not used because one charge can only go to one connected
account. Vendors without a finished Stripe onboarding are skipped and
their share stays with the platform.

### 12. How do you invalidate the product cache?

Cache-aside: read Redis, on a miss read MongoDB and store with a
5-minute TTL plus jitter. On a write: update MongoDB first, then delete
the key, never write the new value into the cache, because two
concurrent writers could otherwise leave the older value there. Checkouts
change stock, so the inventory consumer deletes the pages of products in
`OrderPlaced` and `OrderCancelled`. Remaining staleness is bounded by the
TTL, which is safe because checkout validates stock against MongoDB.
Also: negative caching of "not found", coalescing of concurrent misses,
and fallback to MongoDB if Redis is down.
`packages/libs/redis/cache.ts`.

### 13. Why MongoDB rather than a relational database?

Products have variable attributes and are read as whole documents;
orders embed their lines and shipping address as immutable snapshots.
Documents fit both without joins. The requirements that usually push
toward SQL are met: multi-document ACID transactions on a replica set,
unique indexes, schema validation, atomic conditional updates. Vector
search runs in the same database. What I would miss from SQL: foreign
keys and ad-hoc joins for reporting, which here are aggregation
pipelines (`$unwind`, `$group`; see
`apps/order-service/src/orders/reports.service.ts`) over indexed fields, checked with
`explain()` in CI (`npm run db:explain`).

### 14. Why these service boundaries?

Each service owns data with its own consistency and scaling needs: auth
(credentials), product (read-heavy catalog with cache and search), order
(the consistency-critical write path), payment (an external provider and
its secrets), notification (slow external I/O), analytics (write-heavy
counters that may lag), realtime (long-lived connections). They do not
call each other synchronously: the gateway routes browser requests, and
everything between services goes through Kafka, so a slow email server
cannot slow a checkout. Each service verifies JWTs itself, so auth-service
is not on every request's path.

### 15. How does the WebSocket layer scale beyond one instance?

realtime-service replicas share one Kafka consumer group, so each event
is handled once, and Socket.IO's Redis adapter forwards each emit to
every replica that holds a connection in the target room. Rooms are
assigned by the server from the verified token (`user:<id>`,
`shop:<id>`), never requested by the client. With long polling as a
fallback, the load balancer needs sticky sessions (cookie affinity in
the Ingress). Measured: 1,000 connections across two replicas, every
event delivered, p99 60 ms (`benchmarks/websocket/RESULTS.md`).

### 16. How does semantic search work, and what if the model is down?

A background indexer embeds each product's text (title, brand, category,
tags, description) with all-MiniLM-L6-v2 and stores the vector on the
product; edits re-queue the product, and unchanged text (same hash) is
skipped. A query is embedded (cached in Redis) and matched with
`$vectorSearch`, pre-filtered by category and by a price range parsed
from the text ("under $100"). If embedding fails or takes over 1.5 s,
the same query runs as a `$text` keyword search, the response says
`mode: keyword`, and a circuit breaker skips the model for 30 s. The
provider is an interface: a local model, any OpenAI-compatible API, or
none. `apps/product-service/src/search/`.

## Operations and scale

### 17. How would this handle 100× the traffic?

- *Reads:* product pages are served from Redis; scale product-service and
  the gateway horizontally (stateless; HPA on CPU), add MongoDB read
  replicas for listings and search.
- *Writes:* checkout is bounded by MongoDB write throughput per hot
  product document. For flash sales, shard stock into several counter
  documents per product, or move to a reservation queue per product.
- *Kafka:* more partitions per topic (consumers scale up to the
  partition count), replication factor 3 on a managed cluster.
- *Data:* shard `orders` by `userId` and `shop_orders` by `shopId`;
  move each service to its own database.
- *Realtime:* more replicas behind the Redis adapter; at very high fan-out
  replace the adapter with Redis Streams or a dedicated pub/sub.
- *Measure first:* the Prometheus metrics (latency histograms, outbox
  lag, consumer age) show which of these is the bottleneck.

### 18. How do you know it works? How is it tested and deployed?

Unit tests (Jest) for the business rules; integration tests with
Testcontainers against real MongoDB (including Atlas Vector Search),
Redis and Kafka for checkout concurrency, idempotency, the outbox relay
and its lease, consumers and the dead-letter path, payments and search.
CI (GitHub Actions) runs type checks, both test suites, every migration
on an empty database plus index-plan checks with `explain()`, builds the
services and frontends, validates the Kubernetes manifests, and builds
the Docker images, pushing them to GHCR from `main`. Locally,
`docker compose up` runs everything; `k8s/kind/up.sh` runs it on a kind
cluster.
