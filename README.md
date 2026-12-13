# Eshop

<a alt="Nx logo" href="https://nx.dev" target="_blank" rel="noreferrer"><img src="https://raw.githubusercontent.com/nrwl/nx/master/images/nx-logo.png" width="45"></a>

✨ Your new, shiny [Nx workspace](https://nx.dev) is almost ready ✨.

[Learn more about this workspace setup and its capabilities](https://nx.dev/nx-api/node?utm_source=nx_project&amp;utm_medium=readme&amp;utm_campaign=nx_projects) or run `npx nx graph` to visually explore what was created. Now, let's get you up to speed!

## Finish your CI setup

[Click here to finish setting up your workspace!](https://cloud.nx.app/connect/V7zru8lRmZ)


## Run tasks

To run the dev server for your app, use:

```sh
npx nx serve auth-service
```

To create a production bundle:

```sh
npx nx build auth-service
```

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
(`ghcr.io/<owner>/<repo>/<image>`), tagged with the commit SHA.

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

To see all available targets to run for a project, run:

```sh
npx nx show project auth-service
```

These targets are either [inferred automatically](https://nx.dev/concepts/inferred-tasks?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects) or defined in the `project.json` or `package.json` files.

[More about running tasks in the docs &raquo;](https://nx.dev/features/run-tasks?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)

## Add new projects

While you could add new projects to your workspace manually, you might want to leverage [Nx plugins](https://nx.dev/concepts/nx-plugins?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects) and their [code generation](https://nx.dev/features/generate-code?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects) feature.

Use the plugin's generator to create new projects.

To generate a new application, use:

```sh
npx nx g @nx/node:app demo
```

To generate a new library, use:

```sh
npx nx g @nx/node:lib mylib
```

You can use `npx nx list` to get a list of installed plugins. Then, run `npx nx list <plugin-name>` to learn about more specific capabilities of a particular plugin. Alternatively, [install Nx Console](https://nx.dev/getting-started/editor-setup?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects) to browse plugins and generators in your IDE.

[Learn more about Nx plugins &raquo;](https://nx.dev/concepts/nx-plugins?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects) | [Browse the plugin registry &raquo;](https://nx.dev/plugin-registry?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)


[Learn more about Nx on CI](https://nx.dev/ci/intro/ci-with-nx#ready-get-started-with-your-provider?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)

## Install Nx Console

Nx Console is an editor extension that enriches your developer experience. It lets you run tasks, generate code, and improves code autocompletion in your IDE. It is available for VSCode and IntelliJ.

[Install Nx Console &raquo;](https://nx.dev/getting-started/editor-setup?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)

## Useful links

Learn more:

- [Learn more about this workspace setup](https://nx.dev/nx-api/node?utm_source=nx_project&amp;utm_medium=readme&amp;utm_campaign=nx_projects)
- [Learn about Nx on CI](https://nx.dev/ci/intro/ci-with-nx?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)
- [Releasing Packages with Nx release](https://nx.dev/features/manage-releases?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)
- [What are Nx plugins?](https://nx.dev/concepts/nx-plugins?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)

And join the Nx community:
- [Discord](https://go.nx.dev/community)
- [Follow us on X](https://twitter.com/nxdevtools) or [LinkedIn](https://www.linkedin.com/company/nrwl)
- [Our Youtube channel](https://www.youtube.com/@nxdevtools)
- [Our blog](https://nx.dev/blog?utm_source=nx_project&utm_medium=readme&utm_campaign=nx_projects)
