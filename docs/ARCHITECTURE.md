# Architecture

Eshop is a multi-vendor marketplace: customers buy from several shops in
one order, each vendor sees and fulfils their own part, and the platform
takes a fee on every payment. It is built as Node.js (TypeScript,
Express) microservices behind an API gateway, with MongoDB as the
database, Redis for state that must be fast or shared, Kafka for
asynchronous workflows, and two Next.js frontends.

## Components

```
 Browser (storefront :3000, seller dashboard :3001)
    │  REST /api/v1/*            WebSocket /socket.io
    ▼
 api-gateway :8080 ── routing, rate limit (Redis), timeouts → 502/504, request IDs, merged OpenAPI
    │
    ├── auth-service :6001          users, sellers, admins; JWT access + refresh tokens
    ├── product-service :6003       catalog, images (S3), product cache, semantic search
    ├── order-service :6005         cart (Redis), checkout, order state machine, unpaid-order expiry
    ├── payment-service :6007       Stripe Connect: payments, webhooks, vendor transfers, refunds
    └── realtime-service :6008      Socket.IO; pushes order status and vendor stats
          notification-service :6006   emails (consumer only)
          analytics-service :6004      sales and activity statistics (consumer only)

 MongoDB (replica set, Atlas Vector Search) · Redis · Kafka · S3 (SeaweedFS locally) · SMTP (Mailpit locally)
```

| Service | Owns | Why it is a separate service |
|---|---|---|
| auth | `users`, `sellers` | Credentials and token issuance are security-critical and change rarely; every other service only verifies tokens (shared middleware, no call to auth). |
| product | `products`, `images`, `shops`, `discount_codes`, `site_config` | The most-read data with its own scaling profile (cache, search, an in-process embedding model). |
| order | `orders`, `shop_orders`, carts in Redis | Owns the order state machine and the stock reservation; the consistency-critical write path. |
| payment | `payments` | Talks to Stripe; isolates the third-party dependency, its secrets and its webhooks. |
| notification | no collections (records sent emails in `processed_events`) | Slow, failure-prone external I/O (SMTP) that must never slow a checkout. |
| analytics | `shop_daily_stats`, `productAnalytics`, `userAnalytics` | Write-heavy counters derived from events; can lag without harm. |
| realtime | no collections | Long-lived connections scale differently from request/response services. |

Services share one MongoDB cluster but each writes only its own
collections (a few read others' collections, for example
notification-service reads shop and user contact details). Splitting into
one database per service is the next step if teams or load require it;
the event contracts already decouple the writers.

### How services talk

- **Browser → services:** always through the gateway. It routes by path
  prefix, applies a per-IP rate limit kept in Redis (shared by all
  gateway replicas, failing open if Redis is down), adds an `X-Request-Id`
  that every service logs, and returns the standard error body with 502
  (unreachable) or 504 (no answer within `UPSTREAM_TIMEOUT_MS`). It does
  not retry: most proxied requests are not idempotent, and clients retry
  with an `Idempotency-Key` where it matters.
- **Authentication:** JWT access tokens (short-lived) and refresh tokens
  (rotated, tracked in Redis so a reused refresh token is rejected) in
  HTTP-only cookies. Each service verifies the access token itself with
  the shared middleware, so a request costs no call to auth-service.
- **Service → service:** asynchronous, through Kafka. There are no
  synchronous calls between backend services, so one service being down
  does not fail another's requests; its work waits in Kafka.

## Checkout: the request flow

`POST /api/v1/orders` with an `Idempotency-Key` header:

1. **Idempotency.** The middleware looks up the key (per user) in Redis.
   A finished request's response is replayed; a request still running
   gets 409. The order also stores the key under a unique index, the
   backstop if Redis loses the entry.
2. **Price the cart** (order-service, Redis cart + product documents):
   current prices, shop of each line, stock available.
3. **One MongoDB transaction:**
   - for each line, a conditional update of one product:
     `{ _id, isDeleted: false, stock: { $gte: qty }, sale_price: priced }` →
     `{ $inc: { stock: -qty } }`;
     if any matches nothing, the transaction aborts and the response says
     which product ran out (or changed price);
   - insert the order (`PENDING`, total in cents, expiry time);
   - insert one `shop_order` per vendor (the vendor's lines and share);
   - insert an `OrderPlaced` event into the `outbox_events` collection.
4. **Respond** 201 with the order. The cart is cleared afterwards
   (cosmetic: a failure there does not fail the checkout).
5. **Pay:** `POST /api/v1/payments` creates one Stripe PaymentIntent for
   the order (idempotency key `order-<id>-payment` at Stripe too); the
   browser confirms the card with Stripe.js.
6. **Stripe webhook** → payment-service verifies the signature on the raw
   body, records the payment once (conditional status update) and writes
   `PaymentSucceeded` to its outbox.
7. order-service consumes it and moves the order `PENDING → PAID` in a
   transaction with an `OrderPaid` outbox event. If the order was already
   cancelled (expired), it writes `OrderPaymentRejected` instead and the
   payment is refunded.
8. On `OrderPaid`, payment-service transfers each vendor's share, less the
   platform fee, to their connected Stripe account (separate charges and
   transfers, linked to the charge with `source_transaction`).

Order states: `PENDING → PAID → SHIPPED → DELIVERED`, and `PENDING → CANCELLED`
(by the customer, or by the expiry job after `ORDER_PAYMENT_TIMEOUT_MINUTES`).
Transitions are conditional updates (`where: { id, status: <expected> }`),
so two concurrent transitions cannot both win. Vendors move their own
shop orders to `SHIPPED` and `DELIVERED`; the order follows.

## Events: the flow through Kafka

```
 service transaction ──► outbox_events ──────► relay ──► Kafka topic ──► consumer groups
   (state change + event,     (one per service,     (one replica,        (each service handles
    atomically)                 ordered by time)      Redis lease)         an event once)
```

- **Topics:** `order-events`, `payment-events`, `inventory-events`,
  `analytics-events`, `users-events`, each with a `.dlq` dead-letter
  topic. Three partitions; the key is the order (or shop) ID, so one
  order's events are processed in order.
- **Transactional outbox.** A service never writes to MongoDB and Kafka
  separately (one could succeed and the other fail). It writes the event
  into the `outbox_events` collection in the same transaction as the change.
  A relay publishes unpublished events in order and marks them published.
  One replica runs the relay at a time: a Redis lease (a lock with a TTL,
  renewed while held, released only by its holder's token).
- **At-least-once, handled once.** If the relay crashes after Kafka
  acknowledged but before marking the event published, the event is sent
  again. Consumers therefore deduplicate by event ID:
  - database effects run in a transaction together with recording the
    event ID in `processed_events` (unique per consumer and event), so the
    effect and the record commit together: effectively exactly once;
  - external effects (an email, a Stripe call) are done first and
    recorded after, so a crash in between repeats them once (Stripe calls
    carry idempotency keys, so only an email can be duplicated).
- **Failures.** A failing handler is retried in place with exponential
  backoff (5 attempts), then the message goes to `<topic>.dlq` with the
  error in its headers, so it no longer blocks its partition.
  `npm run kafka:replay-dlq` sends dead letters back once the cause is
  fixed.
- **Who consumes what:** [benchmarks/kafka/WORKFLOWS.md](../benchmarks/kafka/WORKFLOWS.md)
  (13 workflows, 22 handlers in 6 services).

## Key decisions and trade-offs

### Preventing overselling

Stock is reserved by the update itself: `{ stock: { $gte: qty } }` with
`$inc: { stock: -qty }` in one atomic update. MongoDB applies updates to a
document one at a time, so of two buyers racing for the last unit the
second update matches nothing; there is no read-then-write gap to lose.
A `$jsonSchema` validator (`stock >= 0`) is the last line of defence.

Alternatives considered:
- *Optimistic concurrency* (read, then update with `version: read`):
  correct, but contended products cause retries; the conditional `$inc`
  needs no retry because the condition is the business rule itself.
- *Redis `DECRBY`*: fast, but stock would then live in two stores, and
  keeping Redis and MongoDB consistent is a harder problem than the one
  it solves at this scale.
- *Pessimistic locks*: MongoDB has no `SELECT ... FOR UPDATE`; the
  conditional update gives the same guarantee without holding locks.

The transaction around all lines makes a multi-product order all or
nothing. The integration test `checkout.int.spec.ts` runs concurrent
checkouts for more units than exist and checks that exactly the stock was
sold and none went negative.

### Idempotency

`Idempotency-Key` on order creation and payment creation. Redis holds
the key's state (in progress, or the finished response) for 24 hours; a
unique index on `(userId, idempotencyKey)` in `orders` (and on `orderId`
in `payments`) is the durable backstop. Webhooks are idempotent through
conditional updates and the processed-events record, because Stripe
retries deliveries.

### Product cache and invalidation

Cache-aside in Redis for product pages and the category tree: read
Redis, on a miss load from MongoDB and store with a TTL (5 minutes,
plus up to 10% jitter so entries do not expire together). Writes go to
MongoDB, then delete the key (never write the new value into the cache:
two writers could leave the older value). Stock changes made by checkouts
invalidate pages through the inventory consumer (`OrderPlaced`,
`OrderCancelled`). "Not found" is cached for 30 s against slug scans;
concurrent misses in one process share one database load; Redis errors
fall back to MongoDB. The displayed stock may be up to a TTL stale, which
is safe because checkout checks stock in MongoDB.
Measured effect: [benchmarks/cache/RESULTS.md](../benchmarks/cache/RESULTS.md).

### Why MongoDB

Products are documents with variable attributes (custom properties,
specifications, colours, sizes) and are read whole; an order embeds its
line items and address as they were at purchase time. MongoDB stores both
naturally, and still gives what an order system needs: multi-document
ACID transactions (on a replica set), unique indexes, schema validators,
and atomic conditional updates. Atlas Vector Search keeps semantic search
in the same database.
Embedding versus referencing: order lines and the shipping address are
embedded (immutable snapshots, read with the order); products reference
their shop and images (shared, changed independently); shop orders are a
separate collection referencing the order, because vendors query and
update them on their own.

### Semantic search

Product text is embedded with all-MiniLM-L6-v2 (384 dimensions) in a
background indexer, never in a request; vectors are stored on the product
document and searched with `$vectorSearch`, pre-filtered by status,
category and price parsed from the query ("under $100"). If the model
fails or is slow (1.5 s), the search runs as a `$text` keyword search and
says so (`meta.mode`); a circuit breaker skips the model for 30 s after a
failure. The provider sits behind an interface (local model, any
OpenAI-compatible API, or none), and query embeddings are cached in Redis.

### Real-time updates

realtime-service consumes order, payment and analytics events and emits
them to Socket.IO rooms the server chooses from the verified token
(`user:<id>`, `shop:<id>`, `admins`): a client cannot join another
vendor's room. All replicas share one consumer group, so each event is
consumed once; the Redis adapter forwards each emit to the replicas
holding the room's connections. Measured: 1,000 concurrent connections,
p99 delivery 60 ms across two replicas
([benchmarks/websocket/RESULTS.md](../benchmarks/websocket/RESULTS.md)).

### Unpaid orders: a timer, not Kafka

Kafka has no delayed delivery, so the payment timeout is a scheduled job
in order-service that cancels `PENDING` orders past their expiry (a
conditional update, so a payment arriving at the same moment cannot also
succeed) and releases their stock in the same transaction. The
cancellation then travels through Kafka like any other.

### Stripe Connect: separate charges and transfers

One customer payment can cover several vendors, which destination
charges (one connected account per charge) cannot express. The platform
charges once, then on `OrderPaid` transfers each vendor's share less
`PLATFORM_FEE_BPS`. Transfers are made in the platform's settlement
currency at the rate Stripe actually applied, rounded down, so the
platform never transfers more than it received.

## Operations

- **Health:** `/healthz` (process alive, for liveness) and `/readyz`
  (dependencies reachable, for readiness) on every service.
- **Metrics:** `/metrics` in Prometheus format: HTTP latency histograms
  by route, Kafka messages by outcome, cache hits and misses, outbox lag,
  search mode, WebSocket connections and delivery delay.
- **Logs:** JSON (pino) with the request ID, the service name and, for
  events, the event ID.
- **Deployment:** `docker compose up` locally; Kubernetes manifests
  (Kustomize, kind overlay) in `k8s/`; images built and pushed by GitHub
  Actions.

## Known limitations

- The kafkajs client is no longer maintained (it logs a negative-timeout
  warning on Node 24). The Kafka code sits behind a small wrapper
  (`packages/libs/kafka`), which limits a move to another client.
- One shared MongoDB cluster: services are separated by collection
  ownership, not by database.
- The cart holds one line per product (colour and size are recorded on
  the line, not as separate lines).
- Local development runs single-broker Kafka and a single-node replica
  set: no replication, so these show the design, not its availability.
