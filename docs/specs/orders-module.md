# Orders Module — Specification

Status: **v1.0 (as built)** · Owner: Alina Kolomenska · Source: Product Requirements — Orders module

This document is the source of truth for behaviour. Every rule has an ID (`R-<AREA>-<n>`); tests reference
these IDs. Change the spec first, then the tests, then the code.

---

## 1. Scope

In scope: product browsing, order creation with coupon, VAT and totals, simulated payments (success/failure),
automatic 10-minute expiry, asynchronous confirmation email with retries, full refunds, order list/details.

Out of scope (per Product Requirements): authentication, customer and product management, partial refunds,
real payment providers, real email delivery, deployment.

### 1.1 Build priority

Build the core first. Items marked **(optional)** below go beyond what the Product Requirements ask for; build them only if
time allows, and list any that were skipped under known limitations.

1. **(optional, not built)** Manual email retry endpoint (R-EML-5). Without it, a notification that exhausts its retries
   stays `failed` and visible in the UI.
2. **(optional, not built)** Customer lookup endpoint (`GET /customers/lookup`). Without it, the catalogue has a GBP/EUR
   switch, and checkout relies on the email field and `POST /orders/preview` for currency and coupon errors.
3. **(optional, built)** `409 IDEMPOTENCY_KEY_REUSED` for the same key with a different body (R-IDM-1). Without it, a
   reused key simply returns the original order.
4. **(optional, built)** DB `CHECK` constraint on valid `(paymentStatus, orderStatus)` pairs (§5, §6). The service
   layer enforces the pairs either way.
5. **(optional, not built)** CI script that checks every rule ID appears in a test name (§11).

## 2. Inputs from the existing system

Customer: `id, name, email, deliveryCountry ("GB"|"IE"), orderCurrency ("GBP"|"EUR"), completedOrdersCount,
abandonedOrdersCount, discountCoupons: { code, expired, discountPercentage, category ("furniture"|"electronics"|null) }[]`.

Product: `id, name, shortDescription, inStock, allowSellingWhenOutOfStock, category, priceList: { gbpMinor?, eurMinor? }`.
Prices are integer minor units, **excluding VAT**.

> Initial customer and product data comes from the existing system. Until an export is available, we author
> seed fixtures that match these structures exactly (`apps/api/prisma/seed/*.json`, validated with Zod on load) so the
> official data can be dropped in unchanged.

## 3. Business rules and explicit assumptions

Assumptions are marked **(A)**; everything else restates the Product Requirements.

### 3.1 Customer identification
- **R-CUS-1** An order requires an email. Lookup is case-insensitive after trimming (emails stored lower-case).
- **R-CUS-2** If no customer has that email, the order is rejected: `422 CUSTOMER_NOT_FOUND`.
- **R-CUS-3 (A)** Delivery country and order currency come from the customer profile and are snapshotted on
  the order. The customer cannot override them at checkout.
- **R-CUS-4** Supported delivery countries: `GB`, `IE`, enforced by the DB enum and seed validation (no
  runtime error path needed).

### 3.2 Order lines
- **R-ORD-1 (A)** An order has 1–50 lines; each line has a `productId` and an integer `quantity` of 1–100.
- **R-ORD-2 (A)** A product may appear only once per order (duplicate `productId`s → `400 VALIDATION_ERROR`).
- **R-ORD-3** Unknown product → `422 PRODUCT_NOT_FOUND` (details list the ids).
- **R-ORD-4** Prices, names and categories are snapshotted on order lines at creation; later catalogue
  changes do not alter existing orders.
- **R-ORD-5 (A)** All amounts are stored as PostgreSQL `integer`. If any stored amount (order or line
  subtotal, discount, net, VAT or total) would exceed 2,147,483,647 minor units → `422 ORDER_TOO_LARGE`.
  Checking the order-level `subtotalMinor` and `totalMinor` is sufficient, since every other amount is ≤ one of them.

### 3.3 Currency
- **R-CUR-1 (A)** Every product in the order must have a price in the customer's `orderCurrency`
  (`gbpMinor` for GBP, `eurMinor` for EUR). Otherwise the whole order is rejected with
  `422 PRICE_NOT_AVAILABLE_IN_CURRENCY` (details list the product ids). No FX conversion.
- **R-CUR-2 (A)** The catalogue shows prices in the selected customer's currency; products without a price in
  that currency are shown as unavailable and cannot be added to the cart.

### 3.4 Discount coupons
- **R-CPN-1** Coupons belong to a customer; only the ordering customer's coupons can be applied.
- **R-CPN-2 (A)** Coupon codes are matched case-insensitively (trimmed, stored upper-case).
- **R-CPN-3** A coupon is eligible only if `expired === false` and its usage status is `available`.
  Expired → `422 COUPON_EXPIRED`; unknown for this customer → `422 COUPON_NOT_FOUND`; reserved or redeemed
  by another order → `409 COUPON_ALREADY_USED`.
- **R-CPN-4** `category === null` → applies to every line. Otherwise it applies only to lines whose product
  category equals the coupon category (products with `category === null` never match a category coupon).
- **R-CPN-5 (A)** If a category coupon matches no line in the order → `422 COUPON_NOT_APPLICABLE`
  (rather than silently consuming the coupon for a zero discount).
- **R-CPN-6 (A)** At most one coupon per order.
- **R-CPN-7 (A)** `discountPercentage` is an integer 1–100 (validated at seed time).
- **R-CPN-8 (A)** Single use, with a reservation lifecycle:
  `available → reserved` at order creation (same transaction as stock reservation),
  `reserved → redeemed` on successful payment,
  `reserved → available` on expiry,
  `redeemed → available` on refund.
  A payment failure keeps the coupon `reserved` (the order is still payable).

### 3.5 Pricing, discount and VAT — see §4 for the algorithm
- **R-PRC-1 (A)** VAT rates: `GB = 20%` (2000 bps), `IE = 23%` (2300 bps), applied to every product
  (Product Requirements: standard rate for all products). The rate is snapshotted on the order (`vatRateBps`).
- **R-PRC-2 (A)** Discount is applied first; VAT is charged on the post-discount (net) amount.
- **R-PRC-3 (A)** Discount and VAT are calculated **per line** and rounded **half-up** to the nearest minor
  unit; order totals are the sums of line values. No order-level rounding, so lines always add up to totals.
- **R-PRC-4** All arithmetic is integer; rates are integer basis points; no floating-point values anywhere
  in the calculation or in storage.
- **R-PRC-5** The server is authoritative; the client never sends prices or totals.

### 3.6 Stock
- **R-STK-1** At order creation, each line atomically reserves stock: `inStock -= quantity` only if
  `inStock >= quantity` **or** `allowSellingWhenOutOfStock = true`. Otherwise the whole order is rejected
  with `409 INSUFFICIENT_STOCK` (details: `productId`, `requested`, `available`) and nothing is reserved.
- **R-STK-2 (A)** For products with `allowSellingWhenOutOfStock = true`, `inStock` may go negative; the
  negative value is the backorder quantity. This keeps restore arithmetic symmetric.
- **R-STK-3** Stock is restored (`inStock += quantity`) exactly once when an order is **expired** or
  **refunded**. A failed payment attempt does not restore stock (the order is still payable).
- **R-STK-4** Concurrent orders can never oversell a product that disallows selling out of stock.

### 3.7 Payments, expiry and customer counters
- **R-PAY-1** Customers can simulate a successful or failed payment attempt. Every accepted attempt (one made
  while the order is payable) is recorded; attempts rejected with `409` (R-PAY-4/5) change nothing and are not.
- **R-PAY-2 (A)** A failed attempt sets `paymentStatus = failed` but the order stays payable until it expires.
- **R-PAY-3** An order unpaid 10 minutes (`ORDER_PAYMENT_TTL_MS`, default `600000`) after creation becomes
  `expired`, independently of any client activity.
- **R-PAY-4** A payment attempt at or after `expiresAt` is rejected with `409 ORDER_EXPIRED`, even if the
  expiry job has not run yet; the request performs the expiry transition itself, **commits it**, and only
  then returns the error (throwing inside the transaction would roll the expiry back).
- **R-PAY-5** Payment on a `paid`/`refunded` order → `409 ORDER_NOT_PAYABLE`; on `expired` → `409 ORDER_EXPIRED`.
- **R-PAY-6** On successful payment `completedOrdersCount += 1`; on expiry `abandonedOrdersCount += 1`.
  Each happens exactly once per order.
- **R-PAY-7 (A)** A refund does not decrement `completedOrdersCount` (the counter records completed
  checkouts, not net sales).

### 3.8 Confirmation email
- **R-EML-1** After successful payment the customer gets an order confirmation email with the order details
  (lines, quantities, unit prices, discount, VAT, total, currency).
- **R-EML-2** The email is sent asynchronously; the payment response never waits for it.
- **R-EML-3** Email failures never change order or payment status.
- **R-EML-4** The notification is persisted (outbox row) in the same transaction as the payment, so a crash
  between commit and enqueue cannot lose it. Exactly one confirmation notification row exists per order.
- **R-EML-4a** Delivery is **at-least-once**: a crash after the transport accepts the email but before the DB
  records `sent` causes a resend. The `notificationId` is passed to the transport as its idempotency key so a
  real provider can deduplicate. Exactly-once delivery is not claimed.
- **R-EML-5** Temporary failures are retried with exponential backoff (5 attempts: 2s, 4s, 8s, 16s after
  the first). After the last failure the notification is marked `failed` and stays visible; **(optional, §1.1, not
  built)** it can be re-queued manually (`POST /orders/:id/notifications/:notificationId/retry`, which calls `job.retry()`
  on the failed BullMQ job, see §7).
- **R-EML-6 (A)** Email delivery is simulated; the rendered subject/body are stored and viewable in the UI.

### 3.9 Refunds
- **R-REF-1** Only `paid` orders can be refunded, in full. Otherwise `409 ORDER_NOT_REFUNDABLE`.
- **R-REF-2 (A)** Refund is simulated synchronously: `paymentStatus = refunded`, `orderStatus = refunded`,
  stock restored (R-STK-3), coupon released (R-CPN-8). No refund email (out of scope).

### 3.10 Order management and idempotency
- **R-MGT-1** List orders (newest first, cursor-paginated, filter by payment status and by customer email).
  The email filter matches any part of the email, case-insensitively (`ali` finds `alice@example.co.uk`);
  `%`, `_` and `\` in the filter are matched literally, not as wildcards.
- **R-MGT-2** Order detail shows lines, totals, statuses, expiry time, payment attempts, notifications and
  `allowedActions` (computed by the server from the state machine).
- **R-MGT-3 (A)** No authentication (out of scope), so anyone can list any customer's orders; nothing is
  access-controlled. Documented as a known limitation.
- **R-IDM-1** `POST /orders` requires an `Idempotency-Key` header (UUID); missing or malformed →
  `400 IDEMPOTENCY_KEY_REQUIRED`. The same key + same body for the same customer returns the original order
  (`200`) without reserving anything again, including when the original holds the coupon or the last unit
  of stock; **(optional, §1.1, built)** the same key with a different body → `409 IDEMPOTENCY_KEY_REUSED`.
  Algorithm in §8.
- **R-IDM-2** State transitions have idempotent effects: a replayed or concurrent transition that finds the
  order already outside the event's source states changes nothing (no stock, coupon, counter or email side
  effects). Jobs treat this as a successful no-op; HTTP requests get the `409` from §9.

## 4. Pricing algorithm

Helper (integer only, non-negative inputs; plain `number`. Inputs are ≤ 2³¹ and rates ≤ 10 000 bps, so the
intermediate product is ≤ ~2.2 × 10¹³, well inside `Number.MAX_SAFE_INTEGER`; the helper asserts
`Number.isSafeInteger` on inputs and result):

```
roundHalfUpBps(amountMinor, rateBps) = floor((amountMinor * rateBps + 5000) / 10000)
```

Per line `i` (unit price in the order currency, coupon `pct`, VAT `vatBps`):

```
subtotal_i = unitPriceMinor_i * quantity_i
discount_i = couponAppliesTo(line_i) ? roundHalfUpBps(subtotal_i, pct * 100) : 0
net_i      = subtotal_i - discount_i
vat_i      = roundHalfUpBps(net_i, vatBps)
total_i    = net_i + vat_i
```

Order: `subtotal = Σ subtotal_i`, `discount = Σ discount_i`, `net = Σ net_i`, `vat = Σ vat_i`, `total = Σ total_i`.
Invariants: `net = subtotal − discount`, `total = net + vat`, `0 ≤ discount_i ≤ subtotal_i`.

Worked example (GB, GBP, coupon 10% furniture) — used as a unit-test fixture:

| Line | Unit | Qty | Subtotal | Discount (half-up) | Net | VAT 20% (half-up) | Total |
|---|---|---|---|---|---|---|---|
| Chair (furniture) | 4999 | 2 | 9998 | 1000 (999.8↑) | 8998 | 1800 (1799.6↑) | 10798 |
| Headphones (electronics) | 12999 | 1 | 12999 | 0 | 12999 | 2600 (2599.8↑) | 15599 |
| **Order** | | | 22997 | 1000 | 21997 | 4400 | **26397** |

This fixture deliberately distinguishes per-line from order-level rounding: VAT on the order net would be
`21997 × 20% = 4399.4 → 4399`, while the per-line sum is `4400`. Do not "simplify" the test to order-level VAT.

Half-up edge (IE, 23%): `net = 1050 → VAT = 241.5 → 242`. 100% coupon: `net = 0 → VAT = 0 → total = 0`.

## 5. State machine

Two fields, because the Product Requirements ask to show both order and payment status. They are always updated together
in one transaction, and **(optional, §1.1, built)** a DB `CHECK` allows only the valid pairs listed in the table below
(`pending|failed ↔ pending`, `paid ↔ confirmed`, `expired ↔ cancelled`, `refunded ↔ refunded`):
`paymentStatus ∈ {pending, failed, paid, expired, refunded}`,
`orderStatus ∈ {pending, confirmed, cancelled, refunded}`.

| Event | From `paymentStatus` | To `paymentStatus` | `orderStatus` | Side effects (same transaction) |
|---|---|---|---|---|
| `PAYMENT_SUCCEEDED` | `pending`, `failed` | `paid` | `pending → confirmed` | attempt row; coupon `reserved → redeemed`; `completedOrdersCount+1`; email outbox row |
| `PAYMENT_FAILED` | `pending`, `failed` | `failed` | stays `pending` | attempt row |
| `EXPIRE` (now ≥ `expiresAt`) | `pending`, `failed` | `expired` | `pending → cancelled` | stock restored; coupon `reserved → available`; `abandonedOrdersCount+1` |
| `REFUND` | `paid` | `refunded` | `confirmed → refunded` | stock restored; coupon `redeemed → available` |

- Terminal: `expired`, `refunded`. Any event not in the table is rejected (409, see §9) or, for jobs, a no-op.
- `allowedActions`: `pay` when `paymentStatus ∈ {pending, failed}` and `now < expiresAt`; `refund` when `paid`.
- Timestamps: `paidAt`, `expiredAt`, `refundedAt` set by their transitions.

## 6. Data model (PostgreSQL via Prisma)

All money columns are `Int` minor units. All `DateTime` columns are `timestamptz` (`@db.Timestamptz(3)`), so
comparisons with database `now()` (§8) do not depend on the server or session time zone. IDs are UUIDs except
seeded customers/products, which keep their source ids.

> **Abbreviated, not a valid schema as written:** child-side relation fields, foreign keys / `@relation`
> attributes and the `createdAt` / `updatedAt` columns that every table has are omitted for readability.
> The real `schema.prisma` must add them (the indexes below rely on `createdAt` / `updatedAt`).

```prisma
enum DeliveryCountry { GB IE }
enum Currency        { GBP EUR }
enum ProductCategory { furniture electronics }
enum CouponStatus    { available reserved redeemed }
enum OrderStatus     { pending confirmed cancelled refunded }
enum PaymentStatus   { pending failed paid expired refunded }
enum PaymentOutcome  { succeeded failed }
enum EmailType       { order_confirmation }
enum EmailStatus     { pending retrying sent failed }

model Customer {
  id                   String          @id
  name                 String
  email                String          @unique            // lower-cased
  deliveryCountry      DeliveryCountry
  orderCurrency        Currency
  completedOrdersCount Int             @default(0)
  abandonedOrdersCount Int             @default(0)
  coupons              DiscountCoupon[]
  orders               Order[]
}

model DiscountCoupon {
  id                 String           @id @default(uuid())
  customerId         String
  code               String                               // upper-cased
  expired            Boolean
  discountPercentage Int                                  // 1..100
  category           ProductCategory?                     // null = all products
  status             CouponStatus     @default(available)
  customer           Customer         @relation(fields: [customerId], references: [id])
  orders             Order[]
  @@unique([customerId, code])
}

model Product {
  id                         String           @id
  name                       String
  shortDescription           String
  inStock                    Int                          // may be negative (backorders), R-STK-2
  allowSellingWhenOutOfStock Boolean
  category                   ProductCategory?
  priceGbpMinor              Int?                         // exposed as priceList.gbpMinor
  priceEurMinor              Int?                         // exposed as priceList.eurMinor
}

model Order {
  id                     String          @id @default(uuid())
  customerId             String
  customerEmail          String                           // snapshot
  idempotencyKey         String
  requestHash            String                           // sha256 of normalised request body
  deliveryCountry        DeliveryCountry                  // snapshot
  currency               Currency                         // snapshot
  vatRateBps             Int                              // snapshot
  couponId               String?
  couponCode             String?                          // snapshot
  discountPercentage     Int?                             // snapshot
  couponCategory         ProductCategory?                 // snapshot (R-ORD-4); null = all-products coupon
  subtotalMinor          Int
  discountMinor          Int
  netMinor               Int
  vatMinor               Int
  totalMinor             Int
  orderStatus            OrderStatus     @default(pending)
  paymentStatus          PaymentStatus   @default(pending)
  expiresAt              DateTime
  paidAt                 DateTime?
  expiredAt              DateTime?
  refundedAt             DateTime?
  items                  OrderItem[]
  paymentAttempts        PaymentAttempt[]
  notifications          EmailNotificationLog[]
  @@unique([customerId, idempotencyKey])
  @@index([paymentStatus, expiresAt])                     // expiry sweeper
  @@index([customerId, createdAt])
  @@index([createdAt, id])                                // list pagination
}

model OrderItem {
  id             String           @id @default(uuid())
  orderId        String
  productId      String
  productName    String                                   // snapshot
  category       ProductCategory?                         // snapshot
  quantity       Int
  unitPriceMinor Int                                      // snapshot, excl. VAT
  subtotalMinor  Int
  discountMinor  Int
  netMinor       Int
  vatMinor       Int
  totalMinor     Int
  @@unique([orderId, productId])
}

model PaymentAttempt {
  id            String         @id @default(uuid())
  orderId       String
  outcome       PaymentOutcome
  failureReason String?
  createdAt     DateTime       @default(now())
}

model EmailNotificationLog {
  id            String      @id @default(uuid())
  orderId       String
  type          EmailType
  recipient     String
  subject       String
  body          String                                    // rendered text at payment time
  status        EmailStatus @default(pending)
  attemptCount  Int         @default(0)
  lastError     String?
  lastAttemptAt DateTime?
  sentAt        DateTime?
  @@unique([orderId, type])                               // R-EML-4: one confirmation per order
  @@index([status, updatedAt])                            // outbox sweeper
}
```

DB-level guards (migration SQL): `CHECK` constraints for non-negative money columns, `quantity BETWEEN 1 AND 100`,
`discountPercentage BETWEEN 1 AND 100`, `net = subtotal - discount` and `total = net + vat` on orders and items,
a consistent coupon snapshot on orders (no coupon → `couponId`, `couponCode`, `discountPercentage` and
`couponCategory` all null and `discountMinor = 0`; with a coupon → `couponId`, `couponCode` and
`discountPercentage` set, `couponCategory` null only for an all-products coupon), and **(optional, §1.1, built)** valid
`(paymentStatus, orderStatus)` pairs (§5).

Further guards that back rules stated elsewhere: non-negative customer counters (R-PAY-6), lower-cased customer
email (R-CUS-1), upper-cased coupon code (R-CPN-2), `inStock < 0` only when `allowSellingWhenOutOfStock`
(R-STK-1/2/4), `subtotal = unitPrice × quantity` on items, `vatRateBps` 0–10 000, and `sentAt` set exactly when a
notification is `sent` (§7).
- **R-PRD-1 (A)** A product has a price in at least one currency (both `priceList` fields are optional in the
  source data, but a product with neither could never be ordered). Enforced by seed validation and a DB `CHECK`.

## 7. Background processing (BullMQ on Redis, separate worker process)

The API process only enqueues. `src/worker.ts` (Nest application context, no HTTP) runs all processors and can
be scaled independently. Redis runs with AOF persistence and `maxmemory-policy noeviction` (required by
BullMQ). The DB is the source of truth; Redis jobs are a delivery mechanism, and the sweeper repairs anything
Redis lost.

| Queue | Job / `jobId` | Trigger | Options | Processor |
|---|---|---|---|---|
| `order-expiration` | `expire-<orderId>` | after `POST /orders` commits | `delay = expiresAt − now` (600 000 ms), attempts 5, exponential 1 s, `removeOnComplete: true`, `removeOnFail: { age: 7d }` | `OrdersService.expireOrder(orderId)` |
| `order-confirmation-email` | `email-<notificationId>` | after successful payment commits | attempts 5, exponential 2 s, `removeOnComplete: { age: 1h }`, `removeOnFail: { age: 7d }` | `NotificationsService.deliver(notificationId)` |
| `order-maintenance` | scheduler `reconcile` | every 60 s (`upsertJobScheduler`) | single scheduler id, so one run per interval across instances | expiry + outbox sweeps |

The email backoff base (`EMAIL_RETRY_BACKOFF_MS`, default `2000`) and the reconcile interval
(`RECONCILE_INTERVAL_MS`, default `60000`) are configurable so integration tests need not wait in real time;
production uses the defaults above.

**Expiration processor (idempotent):** in one transaction lock the order (`FOR UPDATE`). If `paymentStatus ∉
{pending, failed}` → no-op (already paid/expired/refunded). If DB `now() < expiresAt` (early run) → commit
nothing, call `job.moveToDelayed(expiresAt, token)` and throw `DelayedError` (re-adding the same `jobId` from
inside the running job would be silently ignored). Otherwise apply `EXPIRE` (§5). On successful payment the
API removes the delayed job as an optimisation; correctness does not depend on it.

**Job ids and retention:** BullMQ ignores `add()` for a `jobId` that still exists in any state (waiting,
delayed, active, completed or failed). Hence the retention options above: completed jobs are removed, so a
later re-add is possible. Failed email jobs are kept for 7 days. The reconcile sweep (step 2 below) revives one
with `job.retry()` only while its row is still `pending`/`retrying`; it never retries a row already marked
`failed`. Re-queuing a `failed` email is the job of the optional manual retry endpoint (§1.1), which was not
built (§12).

**Email processor:** load the notification; if `sent` → no-op. Increment `attemptCount`, set `lastAttemptAt`,
call `EmailTransport.send({ idempotencyKey: notificationId, … })`. Success → `sent`, `sentAt` (`lastError` is kept as history of an earlier failed attempt). Failure, or no
answer within `EMAIL_SEND_TIMEOUT_MS` (default `10000`; counts as a failure with `lastError` "timed out") →
`lastError`, status `retrying` (attempts left) or `failed` (final attempt), then rethrow so BullMQ applies
backoff. A timed-out send may still be delivered late; the idempotency key lets the provider drop the duplicate. Never touches the order. Delivery is at-least-once (R-EML-4a).

**Simulated transport** (`SimulatedEmailTransport`, behind an `EmailTransport` port) logs the email and
behaves per env:
`EMAIL_SIMULATION_MODE = success | fail-first-n | always-fail`, `EMAIL_FAIL_FIRST_N` (default 1).
Deterministic on purpose (no random mode), so demos and tests are repeatable. `.env.example` uses
`fail-first-n` with `N=1`, so every confirmation visibly fails once and recovers on retry; `always-fail`
demonstrates the `failed` state.

**Reconcile sweep (every 60 s):**
1. Orders with `paymentStatus ∈ {pending, failed}` and `expiresAt ≤ now()` → `expireOrder` (covers
   a lost delayed job or Redis data loss).
2. Notifications `pending`/`retrying` with `updatedAt` older than 2 min → add `email-<id>` (a no-op if the job
   still exists, see "Job ids and retention"). If that job is already in BullMQ's failed set while the row never
   recorded `failed` (e.g. the DB was unreachable during the last attempts), the sweep calls
   `job.retry('failed', { resetAttemptsMade: true })` instead, since `add()` would be ignored for 7 days.

Both steps read in keyset pages of 100 (by `(expiresAt, id)` / `(updatedAt, id)`), up to 10 pages per run. A
row that fails is logged and skipped, so rows that keep failing cannot hide newer rows behind them.

**Shutdown:** workers close gracefully on SIGTERM (finish active job, stop fetching); BullMQ's stalled-job
check re-runs jobs from crashed workers, which is safe because processors are idempotent (a stalled job can
occasionally run twice).

## 8. Concurrency and consistency

- Transactions run at Read Committed. Conditional `UPDATE … WHERE` statements re-check their predicate after
  acquiring the row lock, so compare-and-set updates are race-free without Serializable isolation.
- **Time:** `expiresAt` is computed and compared with database time (`now()`), not the app server clock, so
  several instances with skewed clocks agree on when an order expires. A transition reads the DB clock once,
  after the order row lock is held (`clock_timestamp()`), and uses that one instant for the `isDue` check and
  for every timestamp it writes (`paidAt`/`expiredAt`/`refundedAt`, the payment attempt's `createdAt`).
  `allowedActions` in responses is computed with the API server's clock, so with clock skew `pay` can be
  offered a few seconds past the DB deadline; the payment then gets `409 ORDER_EXPIRED` (R-PAY-4), which the UI
  explains before reloading the order.
- **Create order** (R-IDM-1 is handled before anything is reserved):
  0. Outside a transaction: resolve the customer (`422 CUSTOMER_NOT_FOUND`), then look up
     `(customerId, idempotencyKey)`. Found → same `requestHash` returns `200` with that order; different
     hash → `409 IDEMPOTENCY_KEY_REUSED`. Nothing else runs.
  1. Begin transaction. Load products and the coupon (plain reads), validate (R-ORD, R-CUR, R-CPN) and price
     them (§4). Prices cannot change concurrently (product management is out of scope). Coupon *availability*
     (`reserved`/`redeemed` → `COUPON_ALREADY_USED`) is not checked here but only by step 4, which runs after the
     header insert: otherwise a same-key request whose step 0 just missed the committed original would get `409`
     instead of the step-2 replay (`200`). Preview checks availability with a plain read *after* its stock
     check, so it reports errors in the same order as creation (stock before coupon).
  2. Insert the order header with its totals, `paymentStatus = pending` and `expiresAt = now() + TTL`. A
     concurrent request with the same key blocks on the unique `(customerId, idempotencyKey)` index while
     holding no other locks. When the first transaction commits, the second gets a unique violation (`P2002`),
     which aborts its transaction; the service then re-reads the existing order **outside** that transaction
     and answers as in step 0. If the first rolls back, the second simply proceeds.
  3. For each line in ascending `productId`: conditional stock decrement (`WHERE id = ? AND (inStock >= qty OR
     allowSellingWhenOutOfStock)`; 0 rows → `INSUFFICIENT_STOCK`).
  4. Conditional coupon reservation (`WHERE id = ? AND status = 'available' AND expired = false`; 0 rows →
     `COUPON_ALREADY_USED`).
  5. Insert order items, commit. Any failure rolls back the header and all reservations. After commit: enqueue
     the expiration job.
- **Transitions** (pay/fail/expire/refund): `SELECT … FROM "Order" WHERE id = ? FOR UPDATE` first, validate
  against §5, then products (ascending id) → coupon → customer. One global lock order (order → products →
  coupon → customer) prevents deadlocks; creation follows it too (new order row → products → coupon).
- A transition that must report an error after changing state (R-PAY-4: expire, then `409 ORDER_EXPIRED`)
  returns a result from the transaction callback and throws only after commit.
- Deadlock/serialization failures retry the whole transaction up to 3 times with jitter: Prisma `P2034`, or
  SQLSTATE `40001`/`40P01` surfaced from raw queries (e.g. as `P2010`). Interactive transactions get an
  explicit `timeout` (10 s) so lock waits under contention do not hit Prisma's 5 s default (`P2028`).
- Multiple API/worker instances are safe: no in-memory state; locks and uniqueness live in Postgres. BullMQ
  normally runs one processor per job; a stalled job may run twice, which idempotent processors tolerate.

## 9. REST API (prefix `/api`, JSON)

Contracts are Zod 4 schemas in `packages/shared/src/contracts/`. Shapes below are abbreviated.

```ts
const Currency = z.enum(['GBP', 'EUR']);
const Country = z.enum(['GB', 'IE']);
const Category = z.enum(['furniture', 'electronics']).nullable();
const Minor = z.number().int().nonnegative();

const CreateOrderRequest = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(100) }))
    .min(1).max(50)
    .refine(items => new Set(items.map(i => i.productId)).size === items.length, 'Duplicate productId'),
  couponCode: z.string().trim().toUpperCase().min(1).max(64).optional(),
});

const OrderLine = z.object({ productId: z.string(), productName: z.string(), category: Category,
  quantity: z.number().int(), unitPriceMinor: Minor, subtotalMinor: Minor, discountMinor: Minor,
  netMinor: Minor, vatMinor: Minor, totalMinor: Minor });

const OrderTotals = z.object({ currency: Currency, deliveryCountry: Country, vatRateBps: z.number().int(),
  coupon: z.object({ code: z.string(), discountPercentage: z.number().int(), category: Category }).nullable(),
  subtotalMinor: Minor, discountMinor: Minor, netMinor: Minor, vatMinor: Minor, totalMinor: Minor });

const OrderQuote = OrderTotals.extend({ lines: z.array(OrderLine) });

const Order = OrderQuote.extend({
  id: z.uuid(), customer: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  orderStatus: z.enum(['pending', 'confirmed', 'cancelled', 'refunded']),
  paymentStatus: z.enum(['pending', 'failed', 'paid', 'expired', 'refunded']),
  expiresAt: z.iso.datetime(), createdAt: z.iso.datetime(),
  paidAt: z.iso.datetime().nullable(), expiredAt: z.iso.datetime().nullable(), refundedAt: z.iso.datetime().nullable(),
  allowedActions: z.array(z.enum(['pay', 'refund'])),
  paymentAttempts: z.array(z.object({ id: z.uuid(), outcome: z.enum(['succeeded', 'failed']),
    failureReason: z.string().nullable(), createdAt: z.iso.datetime() })),
  notifications: z.array(z.object({ id: z.uuid(), type: z.literal('order_confirmation'),
    status: z.enum(['pending', 'retrying', 'sent', 'failed']), attemptCount: z.number().int(),
    lastError: z.string().nullable(), sentAt: z.iso.datetime().nullable(), subject: z.string(), body: z.string() })),
});

const PaymentRequest = z.object({ outcome: z.enum(['succeeded', 'failed']) }); // simulated outcome
const ErrorResponse = z.object({ error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }) });
```

| Method & path | Request | Success | Errors |
|---|---|---|---|
| `GET /health/live`, `GET /health/ready` | — | `200` (ready checks DB + Redis) | `503` |
| `GET /products?currency=GBP\|EUR` | query | `200 Product[]` (+ `priceMinor` in currency or `null`) | `400` |
| `GET /customers/lookup?email=` **(optional, not built)** | query | `200 { id, name, email, deliveryCountry, orderCurrency, completedOrdersCount, abandonedOrdersCount, availableCoupons[] }` | `400`, `404 CUSTOMER_NOT_FOUND` |
| `POST /orders/preview` | `CreateOrderRequest` | `200 OrderQuote` (no reservation, no side effects) | as create, except stock is reported as `409 INSUFFICIENT_STOCK` from a non-locking read |
| `POST /orders` | header `Idempotency-Key: <uuid>`, `CreateOrderRequest` | `201 Order`; replay `200 Order` | `400`, `409`, `422` (see below) |
| `GET /orders?email=&paymentStatus=&cursor=&limit=` | query (`email` is a trimmed substring, 1–254 chars, R-MGT-1; `limit` 1–100, default 20) | `200 { items: OrderSummary[], nextCursor: string\|null }` | `400` |
| `GET /orders/:id` | — | `200 Order` | `404 ORDER_NOT_FOUND` |
| `POST /orders/:id/payments` | `PaymentRequest` | `201 { attempt, order }` (also for a recorded failed attempt) | `404`, `409 ORDER_NOT_PAYABLE`, `409 ORDER_EXPIRED` |
| `POST /orders/:id/refund` | — | `200 Order` | `404`, `409 ORDER_NOT_REFUNDABLE` |
| `POST /orders/:id/notifications/:notificationId/retry` **(optional, not built)** | — | `202` | `404`, `409 NOTIFICATION_NOT_RETRYABLE` (only `failed`) |

`OrderSummary` = `id, customerEmail, currency, totalMinor, orderStatus, paymentStatus, createdAt, expiresAt, itemCount`.

**Error catalogue**

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Zod failure (body/query/params) or unparseable JSON body; `details` = issues |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | missing/invalid `Idempotency-Key` on `POST /orders` |
| 404 | `ORDER_NOT_FOUND` (`NOTIFICATION_NOT_FOUND` and the lookup's `CUSTOMER_NOT_FOUND` belong to the optional endpoints, not built) | path resource missing |
| 404 | `ROUTE_NOT_FOUND` | no route matches the method and path |
| 409 | `INSUFFICIENT_STOCK` | R-STK-1 |
| 409 | `COUPON_ALREADY_USED` | R-CPN-3 |
| 409 | `ORDER_NOT_PAYABLE`, `ORDER_EXPIRED`, `ORDER_NOT_REFUNDABLE` | §5 |
| 409 | `IDEMPOTENCY_KEY_REUSED` (`NOTIFICATION_NOT_RETRYABLE` belongs to the optional retry endpoint, not built) | R-IDM-1 |
| 422 | `CUSTOMER_NOT_FOUND`, `PRODUCT_NOT_FOUND`, `PRICE_NOT_AVAILABLE_IN_CURRENCY` | body references something unusable |
| 422 | `COUPON_NOT_FOUND`, `COUPON_EXPIRED`, `COUPON_NOT_APPLICABLE`, `ORDER_TOO_LARGE` | R-CPN-*, R-ORD-5 |
| 500 | `INTERNAL_ERROR` | anything unexpected (logged on the server, no internals in body) |

Convention: 404 = the URL resource is missing; 422 = the request body refers to something that cannot be used;
409 = conflict with current state or a concurrent request.

## 10. UI flows (apps/web)

1. **Identify** — email field plus demo-customer buttons (no auth). The optional lookup endpoint
   (`GET /customers/lookup`, §1.1) was not built, so the catalogue has a GBP/EUR switch, and once the server quotes
   the order its currency, VAT country and any coupon error come from `POST /orders/preview`.
2. **Catalogue** — product cards with price excl. VAT in the customer's currency, stock badge
   (in stock / backorder / out of stock / not sold in this currency), quantity selector, cart.
3. **Checkout** — cart lines, coupon code field (for the seeded demo customers, their coupons also appear as pills that
   fill in the field; **Apply** applies the code, and the server still validates it), live `POST /orders/preview` (subtotal, discount, net, VAT with
   rate, total) → "Place order" (`POST /orders` with an `Idempotency-Key` that is reused when the same cart is retried and replaced when the cart changes). If the preview rejects the coupon
   (any `COUPON_*` error), the checkout marks it "not applied" with the reason and shows the quote without it;
   placing the order then sends no coupon. Adding an eligible product re-applies it automatically; while a
   rejected coupon is being re-checked (a changed cart, or a refetch such as on returning to the tab),
   "Place order" waits for that verdict, and is enabled again if the coupon is still rejected.
4. **Order detail** — statuses, countdown to `expiresAt`, "Simulate successful payment" /
   "Simulate failed payment", attempt history (newest first, collapsible), refund button, confirmation email
   status with retries and a preview of the email body. Once the server stops offering `pay` for an order
   still stored as `pending`/`failed` (the deadline passed and the expiry job has not committed yet), the page
   shows it as `expired`/`cancelled`, since any payment would be rejected (R-PAY-4), and keeps polling until
   the stored status catches up.
5. **Orders list** — filter by part of the email and by payment status; a table from 1024 px,
   cards below that (total and date on the right from 640 px).
   An order still stored as `pending`/`failed` after its `expiresAt` (browser clock when the list was fetched) shows as
   `expired`/`cancelled`, as on the detail page.
   The payment status filter uses the stored status, so such an order is still listed under `pending` (shown as
   expired) and is missing from `expired` until the worker records the expiry.

## 11. Test plan (acceptance criteria → test level)

Unit (pure, `apps/api/src/orders/domain`): pricing worked example and edge cases (R-PRC-1..4, half-up, 100%
coupon, category vs null coupon, `ORDER_TOO_LARGE`); state machine table, including every disallowed event (§5);
`allowedActions`; coupon eligibility (R-CPN-3..7).

Integration (real Postgres + Redis):
- R-STK-1/4: 10 concurrent orders for a product with `inStock = 3` → exactly 3 succeed, stock = 0, 7 × 409.
- R-STK-2: backorder product goes negative and is restored on expiry.
- R-CPN-8: two concurrent orders with the same coupon → one succeeds, one `409 COUPON_ALREADY_USED`;
  expiry and refund release the coupon; it can then be used again.
- R-PAY-3: with a short `ORDER_PAYMENT_TTL_MS`, the worker alone (no client requests) expires an unpaid order;
  the same holds when the worker is stopped and restarted before the job is due.
- R-PAY-4: payment after `expiresAt` with the expiry job not yet run → `409 ORDER_EXPIRED` and the order is
  committed as `expired` (stock and coupon released).
- R-PAY-4/R-IDM-2: payment racing the expiry job → exactly one of `paid` / `expired`; stock, coupon and
  counters consistent with the winner.
- Expiry job running before `expiresAt` is moved back to delayed and expires the order on time.
- R-PAY-6: repeated expiry job and sweeper on the same order → `abandonedOrdersCount` +1 only.
- R-IDM-1: same `Idempotency-Key` twice (sequential and concurrent), including an order that uses a coupon
  and the last unit of stock → one order, one reservation, replay gets `200`; different body → `409`.
- R-EML-2: payment responds while the transport hangs (the email is still `pending`).
- R-EML-3/5: transport fails twice then succeeds → `sent`, `attemptCount = 3`, order still `paid`;
  always-fail → `failed`, order still `paid`. (Manual retry via `job.retry()` is optional and not built, §12.)
- R-EML-4: payment committed, enqueue skipped (simulated crash) → sweeper delivers the email.
- R-REF-2: refund restores stock, releases the coupon, keeps `completedOrdersCount` (R-PAY-7).
- R-CUS-2, R-CUR-1, R-ORD-3: error codes and no partial reservations.

API (the real Nest app started in the test process, called with `fetch`): status codes and error envelope for each row of §9.

Web (Vitest + RTL + MSW): checkout shows totals from the API, action buttons follow `allowedActions`,
email status badges and polling stop condition, error messages per code.

Traceability **(optional, §1.1, not built)**: every behavioural rule ID (all except documentation-only R-CUS-4 and
R-MGT-3) should appear in at least one test name; a small CI script that greps the test files for this was not built (§12).

## 12. Known limitations

- No authentication: anyone can list any customer's orders (R-MGT-3).
- Payment and refund are simulated synchronously; a real PSP would be asynchronous (webhooks), adding
  `processing` states and webhook idempotency.
- `PAYMENT_FAILED` keeps stock and the coupon reserved until expiry, so repeated failures can hold stock for up
  to 10 minutes, and the customer cannot use that coupon on a new order meanwhile.
- Email delivery is at-least-once; a crash at the wrong moment can send a duplicate confirmation (R-EML-4a).
- No FX conversion; products without a price in the customer's currency cannot be ordered.
- Optional items from §1.1 not built: the manual email retry endpoint (a `failed` email stays `failed`), the
  customer lookup endpoint, and the CI script that checks rule IDs in test names.

## 13. Open Product Questions

- Should a refund decrement `completedOrdersCount`? Current answer: no (assumption R-PAY-7).
- Should a coupon be returned to the customer on refund? Current answer: yes (assumption R-CPN-8).
