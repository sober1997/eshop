# Resume bullets

Each number below is produced by a script in [benchmarks/](../benchmarks)
and recorded in its results file. Rerun the script before quoting a number
from a different setup.

## Revised bullets

- Built a multi-vendor e-commerce platform from 7 **Node.js/TypeScript
  microservices** behind an **API gateway** (routing, Redis rate limiting,
  timeouts, request tracing) with RESTful APIs documented in **OpenAPI**
  and two **Next.js** frontends; checkout reserves stock in a **MongoDB
  multi-document transaction** with conditional updates, proven free of
  overselling by a concurrent integration test (**Testcontainers**).
- Designed an event-driven backbone on **Apache Kafka** carrying **13
  cross-service workflows** (orders, payments, inventory, notifications,
  analytics) through a **transactional outbox**, with idempotent consumers
  and dead-letter topics so a failing consumer never blocks checkout.
- Added a **Redis** cache-aside layer for product pages that **cut database
  reads by 94%** (20,000 requests, cold cache; 91% counting every miss at
  full cost), with cached pages served at a **14 ms median**; Redis also
  holds carts, rotating refresh tokens, idempotency keys and rate limits.
- Built **real-time** order tracking and vendor sales dashboards on
  **WebSockets** (Socket.IO, Redis adapter for multiple replicas), holding
  **1,000 concurrent connections** with every update delivered at **60 ms
  p99** from Kafka to the browser in local load tests.
- Integrated **Stripe Connect** for multi-vendor payment routing: one
  charge per order, a transfer to each vendor less a platform fee, and
  signature-verified webhooks processed idempotently.

## New bullets

- Containerized every service with **multi-stage Docker** images (each
  image holds only the packages its bundle uses), ran the full stack with
  **docker compose**, and wrote **Kubernetes** manifests (Kustomize:
  Deployments, probes, HPA, Ingress, ConfigMaps, Secrets) for a local
  **kind** cluster; **GitHub Actions CI/CD** type-checks, runs unit and
  Testcontainers integration tests, validates manifests and pushes images
  to GHCR.
- Shipped **AI semantic product search**: sentence embeddings
  (all-MiniLM-L6-v2, or any OpenAI-compatible API behind one interface)
  stored in MongoDB and queried with **Atlas Vector Search** together with
  price and category filters parsed from natural language, plus
  "similar products"; embeddings are cached in Redis and search falls back
  to keyword search if the model fails or is slow.

## What changed from the earlier bullets

| Earlier claim | Measured | Source |
|---|---|---|
| Redis cut database reads by 60% | 94% (Zipf) and 95% (uniform) over 20,000 requests; 91% lower bound; 73–75% over 3,000 requests | [cache](../benchmarks/cache/RESULTS.md) |
| Sub-100 ms responses on frequent endpoints | Cached median 14 ms (1 client), 30 ms (5 clients). p95 under load was above 100 ms on the test laptop, so "sub-100 ms" holds only for the median | [cache](../benchmarks/cache/RESULTS.md) |
| 1,000+ concurrent WebSocket connections, sub-second updates | 1,000 connections, 0 dropped, 2,000/2,000 updates delivered, p99 60 ms (2 replicas) | [websocket](../benchmarks/websocket/RESULTS.md) |
| 10+ cross-service workflows | 13 workflows, 22 handlers, 6 consuming services | [kafka](../benchmarks/kafka/WORKFLOWS.md) |

The WebSocket test stopped at 1,000 connections; it was not run higher, so
"1,000+" should read "1,000".
