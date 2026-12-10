# commerce-orders-platform

Orders module for an e-commerce platform: product browsing, order creation with coupons and VAT, simulated
payments, automatic 10-minute expiry, asynchronous confirmation emails with retries, and full refunds.

Behaviour is specified in [`docs/specs/orders-module.md`](docs/specs/orders-module.md). Every rule has an ID
(e.g. `R-PAY-4`), and business-rule tests are named after it. How AI was used:
[`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md).

## Quick start

Prerequisites: Node.js 24 (`.nvmrc`), pnpm 12 (`corepack enable`), Docker with Docker Compose.

```bash
cp .env.example .env          # local defaults that match the Docker services (no real secrets)
docker compose up -d          # PostgreSQL 18 + Redis 7
pnpm install
pnpm db:migrate               # apply migrations to the dev database
pnpm db:seed                  # customers, coupons and products (safe to re-run)
pnpm dev                      # API, BullMQ worker and web app
```

- Web app: http://localhost:5173
- API: http://localhost:3000/api (readiness: `curl http://localhost:3000/api/health/ready`)

`pnpm dev` starts three processes: the HTTP API, the web app and the worker (`apps/api/src/worker.ts`). The
API only enqueues jobs. Expiry and emails need the worker: if unpaid orders stay `pending` in the list after
their deadline, or emails stay `pending`, the worker is not running (for example, only the API was started
with `pnpm --filter @orders/api dev`). Run `pnpm dev` from the repo root.

In production, build with `pnpm build` and run `node dist/src/main.js` and `node dist/src/worker.js`
(`pnpm start` / `pnpm start:worker` in `apps/api`).

Checks (all three must pass; integration tests need Docker running):

```bash
pnpm typecheck && pnpm lint && pnpm test
pnpm test:unit   # unit tests only, no Docker needed
```

Integration tests use a separate `orders_test` database, which `docker/postgres/init` creates the first time
the Postgres volume starts. With an older volume, recreate it with `docker compose down -v` (this deletes
local data). Each test app uses its own BullMQ key prefix and removes its jobs when it closes.

## Architecture

### Proposed production architecture

```mermaid
flowchart LR
  USER["Browser"]
  CDN["CDN / static hosting<br/>SPA build"]
  LB["Load balancer<br/>TLS, rate limits"]
  API["API instances × N<br/>stateless NestJS"]
  W["Worker instances × M<br/>expiry, email, reconcile"]
  PG[("Managed PostgreSQL<br/>primary + standby, backups<br/>source of truth")]
  RD[("Managed Redis<br/>AOF, noeviction<br/>BullMQ queues")]
  PSP["Payment provider"]
  ESP["Email provider"]
  OBS["Logs, metrics, alerts,<br/>queue dashboard"]

  USER -- "static files" --> CDN
  USER -- "HTTPS /api" --> LB --> API
  API -- "transactions, row locks,<br/>outbox row" --> PG
  API -- "enqueue after commit" --> RD
  RD -- "jobs" --> W
  W -- "transitions, email status" --> PG
  W -- "send with idempotency key" --> ESP
  API -- "create payment / refund" --> PSP
  PSP -- "signed webhooks" --> LB
  API & W -. "telemetry" .-> OBS
```

- **SPA** (static files) shows products, the cart, orders and their available actions. The server decides
  prices, totals and which actions are allowed.
- **API** validates input with the shared Zod contracts, runs each use case in one Postgres transaction and
  enqueues jobs only after commit. It keeps no state between requests.
- **Worker** runs the 10-minute expiry, email delivery with retries, and a reconcile sweep every 60 s that
  repairs jobs Redis lost. It never serves HTTP.
- **PostgreSQL** holds orders, stock, coupons, payment attempts and the email outbox. `CHECK` constraints back
  the money and state rules.
- **Redis** holds the BullMQ queues: delayed expiry jobs, email jobs and the reconcile scheduler. Losing it
  delays work but loses nothing, because the sweep rebuilds missing jobs from Postgres.

Implemented and running locally: the SPA, the API, the worker with all three queues, the reconcile sweep,
PostgreSQL with its constraints, Redis with AOF, idempotency keys and health checks (`/api/health/live`,
`/api/health/ready`).

Simulated: payments and refunds (buttons that complete synchronously, no provider), the email transport
(`SimulatedEmailTransport` logs the email and can be set to fail, see `EMAIL_SIMULATION_MODE`), and customer
identity (checkout picks a customer by email, no login).

Needed before production: the CDN and load balancer, several API and worker instances, managed highly
available Postgres and Redis, a real payment provider with webhooks, a real email provider behind the
`EmailTransport` port, authentication and observability. Details in [Production readiness](#production-readiness).

### Local setup

```mermaid
flowchart LR
  subgraph Browser
    SPA["React 19 SPA<br/>(Vite, TanStack Query)"]
  end
  subgraph API["NestJS API (apps/api/src/main.ts)"]
    HTTP["REST /api<br/>Zod validation"]
  end
  subgraph Worker["BullMQ worker (apps/api/src/worker.ts)"]
    EXP["order-expiration<br/>jobId expire-{orderId}"]
    EML["order-confirmation-email<br/>jobId email-{notificationId}"]
    REC["order-maintenance<br/>reconcile every 60 s"]
  end
  PG[("PostgreSQL 18<br/>source of truth")]
  RD[("Redis 7<br/>AOF, noeviction")]

  SPA -- "JSON over HTTP" --> HTTP
  HTTP -- "transactions, row locks,<br/>outbox row" --> PG
  HTTP -- "enqueue after commit" --> RD
  RD -- jobs --> EXP & EML & REC
  EXP & EML & REC --> PG
  REC -. "re-enqueue lost jobs" .-> RD
```

- `packages/shared` holds the Zod contracts. The API validates requests with them and the web app parses
  responses with them.
- `apps/api/src/orders/domain` holds the pure logic: pricing, the state machine, allowed actions and lock
  order. It has no Nest or Prisma imports and is unit-tested on its own.
- The API commits to Postgres first and only then enqueues to Redis. Postgres is the source of truth. If
  Redis loses a job, or is down when the API tries to enqueue, the reconcile sweep finds overdue orders and
  undelivered emails in the database and runs them again.

### Multiple instances and load

- **The API is stateless.** It has no sessions or in-memory caches, so any instance can serve any request
  and more instances can run behind a load balancer. Locks, uniqueness and idempotency keys live in Postgres.
- **Workers scale separately** from the API, by queue backlog. BullMQ gives each job to one worker. Job ids
  are fixed (`expire-{orderId}`, `email-{notificationId}`), so adding the same job twice does nothing.
- **Duplicate runs are harmless.** A job can occasionally run twice, for example after a worker crashes
  mid-job. Each processor locks the order row and checks its state first, so a repeat changes nothing.
  Concurrent expiry, payment and refund calls are covered by integration tests (`concurrency.test.ts`) in
  one process, not with several worker processes running at once.
- **One reconcile run per interval.** The sweep uses a single BullMQ scheduler id, so one run happens per
  interval however many workers there are. If two runs ever overlapped, they would call the same idempotent
  methods and re-add jobs with existing ids, which changes nothing.
- **One clock.** Expiry is judged by the database clock, so instances with skewed clocks agree on the
  deadline.
- **Postgres is the limit.** Every order for a popular product locks that product's stock row briefly. At
  higher load the next steps are connection pooling (e.g. PgBouncer), a read replica for the orders list and
  a trigram index for the email filter.

## Key design decisions

- **Integer minor units.** All money is stored and computed as integer minor units (pence/cents), and rates
  are basis points. Discount and VAT are calculated **per line** and rounded **half-up**
  (`floor((amount × bps + 5000) / 10000)`). Order totals are the sums of the line values, so lines always add
  up to the totals. The worked example in spec §4 is a unit test, and it tells per-line rounding apart from
  order-level rounding. Major units appear only when the web app formats a price for display.
- **Database `CHECK` constraints** back the service rules: non-negative money, `net = subtotal − discount`
  and `total = net + vat` on orders and items, `subtotal = unitPrice × quantity`, quantity 1–100, discount
  1–100%, a consistent coupon snapshot, no negative stock unless backorders are allowed, a lower-case email,
  an upper-case coupon code, `sentAt` set exactly when an email is `sent`, and only the valid
  `(paymentStatus, orderStatus)` pairs from spec §5.
- **Concurrency.** Transactions run at Read Committed and rely on row locks and compare-and-set updates.
  Creating an order decrements stock with `UPDATE … WHERE inStock >= qty OR allowSellingWhenOutOfStock` and
  reserves the coupon with `WHERE status = 'available'`. A transition (pay, fail, expire, refund) first runs
  `SELECT … FOR UPDATE` on the order. Every transaction takes locks in one global order (order → products
  in ascending id → coupon → customer), so two transactions cannot deadlock. Deadlocks or serialization
  failures that happen anyway rerun the whole transaction, up to 3 attempts in total. Expiry is checked
  against the database clock, read once after the lock is held.
- **`Idempotency-Key`.** `POST /orders` requires a UUID key. The same key with the same body returns the
  original order (`200`) without reserving anything again. The same key with a different body returns
  `409 IDEMPOTENCY_KEY_REUSED`. When two requests with the same key run at once, the second waits on the
  unique `(customerId, idempotencyKey)` index and then replays the first. The web app reuses the key when it
  retries the same submission, and creates a new key when the cart changes.
- **State changes and their side effects commit together.** Stock, coupon and customer counters change in the
  same transaction as the order's state. Replaying a transition, or running two at once, changes nothing
  (no double stock restore, no double-counted customer counters). A payment at or after `expiresAt` commits
  the expiry first and then returns `409 ORDER_EXPIRED`.
- **Transactional outbox for emails.** A successful payment writes the rendered confirmation email to
  `EmailNotificationLog` in the payment transaction. The job is enqueued after commit, and the sweep
  re-enqueues the email if that step was lost. Delivery makes 5 attempts with exponential backoff (2, 4, 8 and
  16 s apart). It is at-least-once: the notification id is passed to the transport as an idempotency key.
  Email failures never change the order or payment status.

Further detail: spec §4 (pricing), §5 (state machine), §7 (jobs) and §8 (concurrency).

## Technology choices

- **PostgreSQL:** orders, stock and coupons are relational and must change together. Postgres gives
  transactions, row locks and `CHECK` constraints that enforce the money and state rules in the database.
- **Prisma:** a typed schema and versioned migrations. Row locks and compare-and-set updates use raw SQL
  where Prisma's query API cannot express them.
- **NestJS:** modules and dependency injection let the API and the worker share the same services. The worker
  is a Nest application context with no HTTP server.
- **BullMQ on Redis:** delayed jobs (the 10-minute expiry), retries with exponential backoff and repeatable
  schedulers, persisted in Redis so they survive restarts. Redis alone is not trusted: Postgres stays the
  source of truth.
- **Zod in `packages/shared`:** one contract that the API uses to validate requests and the web app uses to
  parse responses, so the two cannot drift apart silently.
- **React 19, Vite, TanStack Query, Tailwind CSS:** TanStack Query handles caching, retries and polling of
  order status. Plain Tailwind, without a component library, keeps the UI small.
- **Vitest:** unit tests for the pure domain logic, and integration tests against real Postgres and Redis,
  because locking and concurrency bugs only show up against the real database.

## Business assumptions

The full list is in the spec, marked **(A)**. The main ones:

- Delivery country and currency come from the customer profile. Every product in the order must have a price
  in that currency; there is no currency conversion.
- VAT is the standard rate for every product: 20% for GB, 23% for IE. It is charged after the discount.
  Discount and VAT are rounded half-up per line.
- At most one coupon per order. A coupon is reserved when the order is created, used up on payment and
  returned on expiry or refund. A category coupon that matches no line in the order is rejected.
- Stock is reserved when the order is created and restored once if the order expires or is refunded.
  Products that allow selling when out of stock can go negative (backorder).
- A failed payment can be retried until the 10-minute deadline. Stock and the coupon stay reserved until then.
- A payment at or after the deadline is rejected, even if the expiry job has not run yet.
- Refunds are full only. A refund does not decrease `completedOrdersCount`; an expiry increases
  `abandonedOrdersCount`.

## Trying it in the UI

Seeded customers (pick one with the buttons at the top of Checkout; their coupons appear as pills under
the coupon field: click one to fill in the code, then **Apply**):

- **Alice Turner** `alice@example.co.uk` (GB, GBP, 20% VAT). Coupons: `WELCOME10` (10%, all products),
  `FURN10` (10% furniture), `ELEC20` (20% electronics), `FREEBIE100` (100%), `SUMMER15` (expired).
- **Ben Clarke** `ben@example.co.uk` (GB, GBP). No coupons.
- **Siobhán Murphy** `siobhan@example.ie` (IE, EUR, 23% VAT). Coupons: `IRL15` (15%), `FURN25` (25%
  furniture), `SPRING5` (expired).

Useful products: Wireless Headphones (only 3 in stock, good for seeing `INSUFFICIENT_STOCK`), Standing Desk
(backorder allowed, so stock goes negative), Desk Lamp (out of stock), Electric Kettle (GBP only) and Bike Lock
(EUR only).

Scenarios:

1. **Pricing:** as Alice, add 2 chairs and the headphones and apply `FURN10`. The summary shows £263.97, the
   spec §4 worked example, calculated by the server (`POST /api/orders/preview`). Cart lines show the price
   excl. VAT and before discount; discount, VAT and total are in the summary.
2. **Rejected coupon:** as Alice, with only the 27" 4K Monitor in the cart, apply `FURN10` (or the expired
   `SUMMER15`). The cart shows "FURN10 not applied" with the reason and the full-price totals, and **Place
   order** places the order without the coupon. Add a chair and `FURN10` applies again by itself.
3. **Payment failure and retry:** place the order, open it (**Pay or view order**), click **Simulate failed
   payment**. The attempt is recorded and the order stays payable. Then click **Simulate successful payment**.
4. **Email retries:** with `.env.example`'s `EMAIL_SIMULATION_MODE=fail-first-n` and `EMAIL_FAIL_FIRST_N=1`,
   the confirmation email shows `retrying` with the last error, then `sent` about 2 s later, with the
   failure kept as "Earlier attempt failed". With `always-fail` it ends `failed` after 5 attempts (about
   30 s); with `success` it sends at once. Restart `pnpm dev` after changing `.env`.
5. **Refund:** on a paid order, **Refund order** restores stock and makes the coupon available again.
   `completedOrdersCount` is not decremented (R-PAY-7).
6. **Expiry:** leave an order unpaid. When the countdown reaches zero, the page shows it as `expired` at
   once, and the worker records the expiry (releasing stock and coupon) within a few seconds, even with the
   browser closed. To try this quickly, set `ORDER_PAYMENT_TTL_MS=60000` in `.env` and restart.
7. **Orders list:** **Orders** in the top bar lists every order, newest first, with filters for any part
   of the customer email (e.g. `ali`) and payment status.

The customer counters (`completedOrdersCount`, `abandonedOrdersCount`) are not shown in the UI. To check
them after scenarios 3, 5 and 6:

```bash
docker compose exec postgres psql -U orders -d orders -c 'SELECT email, "completedOrdersCount", "abandonedOrdersCount" FROM "Customer";'
```

## Known limitations

- No authentication (out of scope), so anyone can list any customer's orders.
- Payments and refunds are simulated synchronously (see Production readiness for the real-provider flow).
- A failed payment keeps stock and the coupon reserved until the order expires (up to 10 minutes).
- A coupon the server rejects is dropped at checkout: the order is placed at the full price shown, with a
  "not applied" note as the only warning (a product decision; spec §10).
- Web API calls have no client timeout. If a price preview never returns, "Place order" stays disabled until
  the cart changes or the page is reloaded.
- Near the deadline the orders list and the order page can briefly disagree on "expired": the list judges by
  the browser clock when it was loaded, the order page by the server's `allowedActions`.
- The payment status filter uses the stored status. An overdue order the worker has not expired yet is
  listed under `pending` (shown as expired) and is missing from `expired` until the worker records it.
- Email delivery is at-least-once, so a crash at the wrong moment can send a duplicate.
- Optional items from spec §1.1 that were not built: the manual email retry endpoint (a `failed` email stays
  visible), the customer lookup endpoint (checkout uses the server preview instead), and a CI script that
  checks every rule ID appears in a test name.
- The orders list paginates with an `OR` keyset condition instead of a row comparison, and the email filter
  is a substring match (`LIKE '%…%'`). Both are fine at demo volume but would need better indexing (e.g. a
  trigram index) on large tables.

## Production readiness

What would be needed to deploy and run this for real:

- **Authentication and access control:** customers see only their own orders. Staff need a role for the
  full orders list and for refunds.
- **Real payments:** a payment provider, a `processing` state, and signed webhooks handled idempotently
  (by the provider's event id). Refunds would also go through the provider and complete asynchronously.
- **Real email:** a provider behind the existing `EmailTransport` port, using the notification id as its
  idempotency key, plus the manual retry endpoint for `failed` emails.
- **Infrastructure:** managed, highly available Postgres with backups and point-in-time recovery; managed
  Redis with persistence and `noeviction`; a load balancer with TLS; a CDN for the SPA. Container health
  checks can use `/api/health/live` and `/api/health/ready`.
- **Deploys:** CI that runs `pnpm typecheck && pnpm lint && pnpm test`. Migrations run once per deploy
  (`pnpm --filter @orders/api db:migrate:deploy`) before the new code starts, and stay backward compatible
  so old and new instances can run side by side.
- **Configuration and secrets:** database and Redis credentials from a secrets manager instead of `.env`.
  `CORS_ORIGIN` set per environment.
- **Security:** rate limiting (especially on order creation and payment), security headers and request size
  limits.
- **Observability:** structured logs with the order id. Metrics and alerts for queue backlog, failed jobs,
  emails in `failed`, and overdue orders the reconcile sweep had to expire (a sign of lost jobs). A queue
  dashboard (e.g. Bull Board) for inspecting and retrying jobs.
- **Data retention:** clean-up rules for old payment attempts, email bodies and failed jobs, since email
  bodies contain personal data.

## Layout

- `apps/api` — NestJS API and worker, Prisma schema, migrations and seed (`prisma/seed/*.json`)
- `apps/web` — React 19 + Vite SPA (Tailwind CSS v4)
- `packages/shared` — Zod API contracts and inferred types
- `docs/` — spec and AI workflow notes
