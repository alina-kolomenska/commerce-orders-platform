# commerce-orders-platform

Orders module for an e-commerce platform: product browsing, order creation with coupons and VAT, simulated
payments, automatic 10-minute expiry, asynchronous confirmation emails and refunds.
Behaviour is specified in [`docs/specs/orders-module.md`](docs/specs/orders-module.md).

The full order lifecycle works in the browser: place an order, pay (or fail and retry), watch unpaid orders
expire after 10 minutes, follow the confirmation email's retries, and refund.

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
pnpm dev                      # API on http://localhost:3000/api, web on http://localhost:5173, worker
```

`pnpm dev` runs three processes: the HTTP API, the web app and the BullMQ worker (`apps/api/src/worker.ts`:
order expiry, confirmation emails and the 60-second reconcile sweep). Expiry and emails need the worker; the API
only enqueues. In production run `node dist/src/main.js` and `node dist/src/worker.js` (`pnpm start` /
`pnpm start:worker` in `apps/api`).

Health check: `curl http://localhost:3000/api/health/ready` (checks Postgres and Redis).

Open http://localhost:5173, pick a demo customer (Alice and Ben are GB/GBP, Siobhán is IE/EUR), add products,
optionally apply one of their coupons (e.g. `FURN10` or `WELCOME10` for Alice) and place the order. Totals come
from the server (`POST /api/orders/preview`).

After placing an order, open it (**Pay or view order**, or **Orders** in the top bar):

- **Simulate failed payment** records a failed attempt; the order stays payable until the countdown ends.
- **Simulate successful payment** confirms it, redeems the coupon and creates the confirmation email. With
  `.env.example`'s `EMAIL_SIMULATION_MODE=fail-first-n` the email fails once, shows `retrying` with the error,
  then `sent` about 2 seconds later. `always-fail` ends in `failed` after 5 attempts; `success` sends at once.
- **Refund order** restores stock and releases the coupon.
- Leave an order unpaid: when the countdown reaches zero the worker expires it (stock and coupon released). Set
  `ORDER_PAYMENT_TTL_MS=60000` in `.env` to try this in one minute.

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
