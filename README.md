# commerce-orders-platform

Orders module for an e-commerce platform: product browsing, order creation with coupons and VAT, simulated
payments, automatic 10-minute expiry, asynchronous confirmation emails and refunds.
Behaviour is specified in [`docs/specs/orders-module.md`](docs/specs/orders-module.md).

> Work in progress: you can browse products and place orders (with coupons, VAT and stock reservation) in the
> browser. Payments, the expiry worker, confirmation emails, refunds and order lists are being built next.

## Prerequisites

- Node.js 24 (`.nvmrc`)
- pnpm 12 (`corepack enable`)
- Docker with Docker Compose

## Setup

```bash
pnpm install
cp .env.example .env          # local defaults; matches the Docker services
docker compose up -d          # PostgreSQL 18 + Redis 7
pnpm db:migrate               # apply migrations
pnpm db:seed                  # customers, coupons and products (safe to re-run)
pnpm dev                      # API on http://localhost:3000/api, web on http://localhost:5173
```

Health check: `curl http://localhost:3000/api/health/ready` (checks Postgres and Redis).

Open http://localhost:5173, pick a demo customer (Alice and Ben are GB/GBP, Siobhán is IE/EUR), add products,
optionally apply one of their coupons (e.g. `FURN10` or `WELCOME10` for Alice) and place the order. Totals come
from the server (`POST /api/orders/preview`).

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test        # unit + integration (needs Docker running)
pnpm test:unit   # unit only, no Docker needed
```

Integration tests run against a separate `orders_test` database, created by `docker/postgres/init` the first
time the Postgres volume starts. With an older volume, recreate it with `docker compose down -v` (deletes local
data).

## Layout

- `apps/api` — NestJS API, Prisma schema, migrations and seed (`prisma/seed/*.json`)
- `apps/web` — React 19 + Vite SPA
- `packages/shared` — Zod API contracts shared by both apps
