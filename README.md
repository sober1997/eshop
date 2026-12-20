# Eshop

Eshop is a multi-vendor marketplace. Customers browse and search a shared
catalog, check out one cart containing products from several shops, and pay
once through Stripe Connect; each vendor gets their share, less a platform
fee, and sees the sale arrive live on their dashboard. It is built as
Node.js (TypeScript, Express) microservices behind an API gateway, with
MongoDB as the database, Redis for caching, carts, sessions and rate
limits, Kafka for asynchronous workflows through a transactional outbox,
Socket.IO for live updates, and two Next.js frontends. `docker compose up`
runs all of it locally, and the same images run on Kubernetes.

## Architecture

```
 Browser: storefront :3000 · seller dashboard :3001
    │  REST /api/v1/*             WebSocket /socket.io
    ▼
 api-gateway :8080   routing · Redis rate limit · timeouts → 502/504 · request IDs · merged OpenAPI
    │
    ├── auth-service :6001        customers, vendors, admins · JWT access + rotating refresh tokens
    ├── product-service :6003     catalog · images (S3) · Redis product cache · semantic search
    ├── order-service :6005       Redis cart · checkout transaction · order state machine · expiry
    ├── payment-service :6007     Stripe Connect · signed webhooks · vendor transfers · refunds
    └── realtime-service :6008    Socket.IO + Redis adapter · order status and vendor stats
                                  │
          ┌───────────── Kafka (order-, payment-, inventory-, analytics-, users-events) ─────────────┐
          │  written through a transactional outbox · consumers deduplicate · failures go to a DLQ   │
          └──────────────────────────────────────────────────────────────────────────────────────────┘
          notification-service :6006   order and low-stock emails
          analytics-service :6004      per-shop daily sales, product and user activity

 MongoDB replica set (transactions, Atlas Vector Search) · Redis · Kafka · S3 (SeaweedFS) · SMTP (Mailpit)
```

Service boundaries, the checkout request flow, the event flow and the
design decisions (overselling, idempotency, cache invalidation, outbox)
are explained in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

| Area | Technology |
|---|---|
| Services | Node.js 24, TypeScript, Express, Nx monorepo, webpack |
| API | REST under `/api/v1`, zod validation, OpenAPI 3.1 and Swagger UI generated from the route schemas, one error format |
| Database | MongoDB (replica set): Prisma plus the native driver for transactions and aggregations, JSON-schema validators, migrate-mongo migrations, indexes checked with `explain()` |
| Cache and state | Redis: product cache (cache-aside, TTL), carts, refresh tokens, idempotency keys, rate limits, Socket.IO adapter, leader lease |
| Messaging | Apache Kafka (kafkajs): transactional outbox, idempotent consumers, dead-letter topics |
| Real time | Socket.IO with the Redis adapter |
| Payments | Stripe Connect (test mode): separate charges and transfers, platform fee |
| AI | Semantic product search: all-MiniLM-L6-v2 embeddings (local, or any OpenAI-compatible API) and Atlas Vector Search, with keyword fallback |
| Frontend | Next.js 16, React, TanStack Query, Tailwind |
| Testing | Jest, Testcontainers (MongoDB, Redis, Kafka), load-test scripts (Node.js) |
| Delivery | Multi-stage Docker images, docker compose, Kubernetes (Kustomize, kind), GitHub Actions to GHCR |
| Observability | pino structured logs with request IDs, `/healthz` and `/readyz`, Prometheus `/metrics` |

## Features

- **Accounts:** customer and vendor sign-up with email OTP, Google
  sign-in, JWT access tokens with rotating refresh tokens, password reset,
  admin role, rate-limited login.
- **Catalog:** vendors manage their own products and images, admins manage
  all; categories; pagination, sorting, price and category filters;
  keyword search; natural-language semantic search and "similar products".
- **Cart and checkout:** a persistent cart per user; checkout in one
  MongoDB transaction that reserves stock with a conditional update (no
  overselling, proven by a concurrent test), creates the order and one
  sub-order per vendor, and records the `OrderPlaced` event; idempotency
  keys on order creation and payment.
- **Orders:** `PENDING → PAID → SHIPPED → DELIVERED`, with `CANCELLED`
  and automatic cancellation of unpaid orders (stock is released).
- **Payments:** one Stripe charge per order, a transfer to each vendor's
  connected account when it is paid, refunds on cancellation, signature
  verified webhooks processed once.
- **Real time:** customers watch their order status change; vendors see
  new orders and daily sales update live.
- **Vendor and admin dashboards:** vendor orders and fulfilment, sales
  analytics, Stripe onboarding; admin product and order management and
  sales reports built with aggregation pipelines.

## Quick start

```sh
cp .env.example .env              # local defaults; add Stripe test keys to try payments
docker compose up -d --build
docker compose run --rm migrate npm run db:seed   # optional demo data
```

Then open the storefront at http://localhost:3000, the seller dashboard
at http://localhost:3001, the API docs at http://localhost:8080/docs and
the captured emails at http://localhost:8025. Details below.

## Benchmarks

Each number below comes from a script in [benchmarks/](benchmarks), with
the setup and raw results next to it. All were measured on one laptop.

| What | Result | Details |
|---|---|---|
| Product cache: database reads per product-page request | 3.0 without the cache, 0.15–0.18 with it (about 94% fewer) at 20 concurrent clients | [benchmarks/cache](benchmarks/cache/RESULTS.md) |
| WebSocket fan-out | 1,000 concurrent connections, none dropped; Kafka-to-client p99 60 ms across 2 replicas | [benchmarks/websocket](benchmarks/websocket/RESULTS.md) |
| Kafka workflows | 13 cross-service workflows, 22 handlers, 6 consuming services | [benchmarks/kafka](benchmarks/kafka/WORKFLOWS.md) |

## Development

```sh
npm install
npm run infra:up                  # MongoDB, Redis, Kafka, S3, Mailpit in Docker
npm run db:migrate && npm run db:seed
npm run dev                       # every service and both frontends
npm run typecheck && npm test && npm run test:integration
```

Interview-style questions about the design, answered from the code:
[docs/INTERVIEW_NOTES.md](docs/INTERVIEW_NOTES.md). Resume bullets backed
by the benchmarks: [docs/RESUME.md](docs/RESUME.md).

## Run everything with Docker

```sh
docker compose up -d --build
docker compose run --rm migrate npm run db:seed   # optional demo catalog
```

This starts MongoDB (with vector search), Redis, Kafka, S3-compatible
storage and Mailpit, applies the migrations, and runs every service, the
gateway on http://localhost:8080, the storefront on http://localhost:3000
and the seller dashboard on http://localhost:3001. Emails land in Mailpit
at http://localhost:8025. If port 8080 is taken, set `GATEWAY_PORT` (the
frontends are built with that address). Stripe keys and JWT secrets are
read from `.env` when present; local-only defaults apply otherwise.

Images: one multi-stage Dockerfile for the Node.js services
([docker/service.Dockerfile](docker/service.Dockerfile)) and one for the
Next.js frontends ([docker/next.Dockerfile](docker/next.Dockerfile)). A
service image holds its webpack bundle and only the packages that bundle
requires ([scripts/docker/runtime-deps.mjs](scripts/docker/runtime-deps.mjs)),
and runs as a non-root user.

To work on the services on the host instead, start only the
infrastructure with `npm run infra:up`.

## Kubernetes (kind)

```sh
k8s/kind/up.sh     # needs docker, kind and kubectl
```

creates a local [kind](https://kind.sigs.k8s.io) cluster with ingress-nginx
and metrics-server, builds and loads the images, and applies
[k8s/overlays/kind](k8s/overlays/kind): the storefront is then at
http://shop.localhost and the seller dashboard at http://seller.localhost.

- [k8s/base](k8s/base): a Deployment and Service per service with
  readiness (`/readyz`) and liveness (`/healthz`) probes, resource limits
  and non-root containers; a ConfigMap; the migration Job; an Ingress that
  sends `/api` and `/socket.io` to the gateway on each frontend's host; and
  CPU HorizontalPodAutoscalers for the gateway, catalog, orders and
  realtime services.
- [k8s/overlays/kind](k8s/overlays/kind): in-cluster MongoDB, Redis, Kafka,
  SeaweedFS and Mailpit, plus local-only Secrets. A cloud overlay would
  replace these with managed services (Atlas, ElastiCache, MSK, S3) and
  real secrets.

## CI/CD

[.github/workflows/ci.yml](.github/workflows/ci.yml) runs on every push and
pull request: type checks, unit tests, integration tests (Testcontainers:
MongoDB, Redis, Kafka), migrations on an empty database with index-plan
checks, service and frontend builds, and validation of the compose file
and the rendered Kubernetes manifests (kubeconform). It then builds every
image; on `main` the images are pushed to GitHub Container Registry
(`ghcr.io/<owner>/<repo>-<image>`), tagged with the commit SHA.

## Google sign-in

Create a Google OAuth client ID for a web application and add the user UI's
origins to its authorized JavaScript origins. Configure the same client ID in
both environments:

- `GOOGLE_CLIENT_ID` in the auth-service environment
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID` in the user UI environment at build time

Google credentials are verified by the auth service before a user session is
created. No Google client secret is required for this ID-token sign-in flow.
The `users.googleId` field stores Google's stable account ID, and `/set-password`
lets passwordless users verify their email with an OTP before setting an Eshop
password.

## Database migrations

Indexes, validators and data backfills are versioned migrations in
`migrations/` (migrate-mongo). Confirm `DATABASE_URL` points to the intended
database, back up production data, then run `npm run db:migrate`
(`npm run db:migrate:status` shows what has been applied).

Do not run `npx prisma db push` against a migrated database: it drops the
indexes Prisma cannot declare, including the product search index.

`npm run db:seed` adds a reproducible demo catalog and order history
(20 shops, 2,000 products, 200 customers, 3,000 orders; `-- --reset`
removes it). `npm run db:explain` checks with
`explain()` that each hot query uses its index; CI runs both against a
fresh database.

## API documentation

With the services running, Swagger UI for the whole API is at
`http://localhost:8080/docs` (the gateway) and the OpenAPI document at
`/openapi.json`. Each service also serves its own at `/docs`. The
documents are generated from the route declarations and their zod
schemas, so they always match the code.

## Events

Services publish events to Kafka through a transactional outbox: the
event is written in the same MongoDB transaction as the change it
describes, and a relay in the owning service publishes it. Consumers:

| Service | Port | Consumes | Does |
|---|---|---|---|
| product-service | 6003 | `order-events` | evicts product cache, publishes low-stock alerts to `inventory-events`, sales counts |
| analytics-service | 6004 | `order-events`, `users-events` | per-shop daily sales, product and user activity |
| notification-service | 6006 | `order-events`, `inventory-events` | customer and vendor emails (Mailpit locally, `http://localhost:8025`) |

| payment-service | 6007 | `order-events` | Stripe transfers to vendors on `OrderPaid`, refunds, cancels unpaid intents |
| order-service | 6005 | `payment-events` | marks orders PAID on `PaymentSucceeded` |
| realtime-service | 6008 | `order-events`, `payment-events`, `analytics-events` | pushes order status and live sales to browsers (Socket.IO) |

A message that keeps failing goes to `<topic>.dlq`. After fixing the
cause, `npm run kafka:replay-dlq -- --topic order-events [--group notifications]`
puts it back; consumers skip events they have already processed.

## Live updates (WebSocket)

realtime-service pushes order status to customers and live orders and
daily sales to vendors over Socket.IO, at `/socket.io` through the
gateway. The handshake is authenticated like any request (access token in
`auth.token` or the access cookie), and the server puts each connection in
the rooms its account allows. With several replicas, the Redis adapter
carries each message to every replica's connections.

Load test (1,000 connections, delivery latency):
[benchmarks/websocket](benchmarks/websocket/RESULTS.md).

## Payments (Stripe Connect, test mode)

The platform charges the customer once per order; when the order is paid,
each vendor's share less `PLATFORM_FEE_BPS` is transferred to their
connected account (separate charges and transfers). To try it locally:

1. Put your test keys in `.env`: `STRIPE_SECRET_KEY` and
   `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
2. Forward webhooks with the [Stripe CLI](https://docs.stripe.com/stripe-cli)
   and put the `whsec_...` it prints in `STRIPE_WEBHOOK_SECRET`:
   `stripe listen --events payment_intent.succeeded,payment_intent.payment_failed,payment_intent.canceled --forward-to localhost:8080/api/v1/payments/webhooks/stripe`
3. Vendors connect an account from the seller dashboard (Stripe's hosted
   onboarding). Vendors without one are skipped: the platform holds their
   share.

Test cards: `4242 4242 4242 4242` succeeds, `4000 0000 0000 0002` is declined.

## Semantic search (AI)

`GET /api/v1/products/search?q=warm waterproof jacket under $100` ranks
products by meaning, not shared words: product-service embeds each
product's title, brand, category, tags and description, and MongoDB
Atlas Vector Search finds the products nearest to the embedded query.
Price phrases in the query become filters, applied together with category
inside the vector search. `GET /api/v1/products/:slug/similar` powers "You
may also like".

- **Model:** all-MiniLM-L6-v2 runs inside product-service by default: no
  API key and no cost. `EMBEDDINGS_PROVIDER=openai` uses any
  OpenAI-compatible embeddings API instead (see `.env.example`).
- **Vector store:** MongoDB itself. docker compose runs
  `mongodb-atlas-local`, which includes Atlas Search; on MongoDB Atlas the
  same index works unchanged.
- **Indexing:** creating or editing a product queues it; a background
  indexer embeds the queue in batches (the seeded catalog of about 2,000
  products took about 30 seconds on a laptop CPU). `npm run search:reindex`
  queues products again, for example after switching models.
- **Fallback:** if the model fails or takes over 1.5 s, the same query runs
  as a keyword search and the response's `meta.mode` says `keyword`. Query
  embeddings are cached in Redis.

## Kafka TLS

The Kafka client verifies the broker certificate by default. If your broker
uses a private CA (for example, an Aiven Kafka service), download its CA
certificate from the provider and set `KAFKA_SSL_CA_PATH` to the certificate
file's path in the environment used to run the Kafka service and user UI.
Certificate verification remains enabled; do not disable TLS verification to
work around certificate errors.
