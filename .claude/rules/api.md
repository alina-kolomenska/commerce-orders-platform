---
paths:
  - "apps/api/**"
---

# API rules (apps/api)

- **Validation:** every controller input (body, params, query) is parsed with the Zod schema from
  `@orders/shared` via Nest's native `StandardSchemaValidationPipe` (global, with an `exceptionFactory` that
  returns the `VALIDATION_ERROR` envelope). The `Idempotency-Key` header is parsed separately and fails with
  `400 IDEMPOTENCY_KEY_REQUIRED`, not `VALIDATION_ERROR`. Responses are built from shared types; never
  return raw Prisma entities.
- **Layering:** controller (HTTP only) → service (use-case, owns the transaction) → repository/Prisma.
  Pure domain logic (pricing, state machine) lives in `src/orders/domain/` with no Nest/Prisma imports and
  is unit-tested in isolation.
- **Transactions:** each state-changing use-case is one `prisma.$transaction` (Read Committed). Lock the order
  row (`SELECT … FOR UPDATE`) or use conditional `updateMany` (compare-and-set on current status / stock)
  and check the affected row count. Lock order: order row → products (ascending id) → coupon → customer.
  Retry the whole transaction (max 3) on deadlock/serialization errors (Prisma `P2034`, or SQLSTATE
  `40001`/`40P01` from raw queries) and set an explicit interactive-transaction `timeout`. If a use-case must
  commit a state change and still return an error (expire-then-409), throw only after commit.
- **Side effects after commit:** enqueue BullMQ jobs only after the transaction commits. Anything that must
  not be lost (confirmation email) is first written to the DB in the same transaction (outbox row) so the
  sweeper can re-enqueue it.
- **Job idempotency:** deterministic `jobId`s (`expire-<orderId>`, `email-<notificationId>`; no `:` in ids).
  `add()` with an existing `jobId` is silently ignored, so set `removeOnComplete`/`removeOnFail` as in spec §7,
  use `job.retry()` for failed jobs and `moveToDelayed` + `DelayedError` to postpone a running job.
  Processors re-read state from the DB and no-op if the transition already happened. Processors are thin
  and call the same service methods as the HTTP layer.
- **Errors:** throw domain errors (`DomainError(code, details)`); one global exception filter maps them to
  `{ error: { code, message, details? } }` and the HTTP status from spec §9. Never leak stack traces or
  Prisma messages. Validation failures → 400 `VALIDATION_ERROR` with Zod issues in `details`.
- **Money:** only via the pricing helpers (`roundHalfUpBps`, `calculateOrderTotals`). Integers in, integers out.
- **Config:** read env through a Zod-validated config module; fail fast at startup on invalid config.
- **Tests:** unit for domain; integration against real Postgres + Redis (docker compose) for transactions,
  concurrency races and workers. Use fake clocks/config (`ORDER_PAYMENT_TTL_MS`) instead of real waits.
