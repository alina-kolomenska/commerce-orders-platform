# AI-Assisted Development Log

A running log of how AI tools were used, with representative prompts. I review, edit and
own every artefact; AI output is treated as a draft until reviewed.

Tools: Claude Code (Claude Opus 5.5) in the terminal, with project rules in `AGENTS.md` / `CLAUDE.md`,
path-scoped rules in `.claude/rules/`, and a read-only `reviewer` sub-agent (`.claude/agents/reviewer.md`).

## Approach

- **Spec-Driven Development:** `docs/specs/orders-module.md` is written before any code. Every business rule
  has an ID; tests reference these IDs, so it is visible which requirement each test proves.
- **Test-Driven Development:** failing test first; tests are never edited to make code pass.
- **Guardrails over trust:** commits and pushes need my explicit approval (`.claude/settings.json` asks before
  `git commit`/`git push`); the agent's file tools are denied access to `.env` files; a separate read-only reviewer agent
  audits money math, concurrency and state transitions before each commit.
- **Small sessions:** one vertical slice per session with written hand-off notes instead of auto-compaction.

## Phase 1 — Requirement analysis, assumption locking, architecture

**What AI did**

1. Read the Product Requirements and listed the gaps they leave open: VAT rates and rounding; whether
   discount applies before VAT; coupon eligibility, category matching and single-use lifecycle; currency
   mismatch between customer and product prices; when stock is reserved and what
   `allowSellingWhenOutOfStock` means for the stock number; meaning of the customer counters; whether a failed
   payment is terminal; payment racing the 10-minute expiry; side effects of refunds; email retry and
   dead-letter handling; double-submitted orders; missing seed data; no authentication.
2. Turned my decisions (VAT GB 20% / IE 23% on post-discount amounts, coupon rules, 422 on currency mismatch,
   reserve stock at creation, counters on payment/expiry) into numbered rules and filled the remaining gaps with
   explicit, flagged assumptions (marked **(A)** in the spec).
3. Designed the state machine, Prisma schema, REST contracts (Zod), BullMQ queues and the concurrency strategy.

**Where AI refined or challenged the requirements** (reviewed and accepted by me unless noted)

- *Failed payments are not terminal.* The initial rules listed `pending → failed` but released stock/coupons only on
  `expired`/`refunded`. If `failed` were terminal, stock would be locked forever, so the spec makes `failed`
  retryable until expiry (`failed → paid | expired`).
- *Category coupon with no matching items* is rejected (`422 COUPON_NOT_APPLICABLE`) instead of silently
  burning the coupon for a zero discount.
- *Rounding:* per-line half-up in integer basis points, so receipt lines always add up to the totals; the
  worked example in spec §4 becomes the first unit-test fixture.
- *Durability beyond BullMQ:* email uses a transactional outbox row, and a 60-second reconcile job re-expires
  overdue orders and re-queues stuck emails, so losing Redis data or crashing between commit and enqueue
  loses nothing.
- *Payment after `expiresAt`* is rejected by the API even if the expiry job is late (no reliance on job timing).
- *Seed data:* the requirements mention initial data but none was provided yet, so fixtures matching the
  existing customer/product structures (spec §2) are authored and validated with Zod, replaceable by the
  official data.
- Open product questions recorded in spec §13: refund vs `completedOrdersCount`; coupon returned on refund.

**AI review pass.** A separate reviewer sub-agent audited the harness and spec before the first commit. It
checked the worked pricing example by hand and found design flaws that were fixed in the spec before any
code existed:
- Idempotent order creation reserved stock and the coupon *before* checking the idempotency key, so a replay
  of an order with a coupon would have failed with `COUPON_ALREADY_USED` instead of returning the original.
  Fixed: key lookup first, order header inserted before any reservation (spec §8).
- BullMQ silently ignores `add()` for an existing `jobId`, which would have broken "re-enqueue" in the expiry
  processor and the manual email retry. Fixed with `moveToDelayed` + `DelayedError`, `job.retry()` and explicit
  job retention.
- "Never double-sends email" was an over-claim; the spec now states at-least-once delivery with an idempotency key.
- Smaller fixes: Int overflow check on every stored amount, DB time for expiry, deadlock SQLSTATEs, missing
  tests for worker-only expiry, a deterministic email simulation (random mode dropped).
- Pushed back on one suggestion: deriving `orderStatus` from `paymentStatus`. The requirements ask to show both, so
  both are stored and always updated together (a DB `CHECK` on valid pairs is optional, see "Build priority" in spec §1.1).

**Human review notes:**
- Kept confidential source material out of the repository (stored in a gitignored folder) and removed all
  references to it from tracked files.
- Questioned the AI's convention of putting rule IDs in test names (not in the requirements). After discussing the
  trade-offs I kept it, but only for business-rule tests, not plumbing tests.
- Checked the AI's flagged risks myself before accepting them:
  - accepted failed payments being retryable until expiry (R-PAY-2)
  - changed the target from Node 26 to Node 24 LTS so reviewers can run it
  - decided `.env.example` should be committed with local-only values
- Asked for an independent AI review before the first commit and had its findings fixed in the spec. I then
  read the redesigned order-creation flow (spec §8) myself, as I need to be able to explain it.
- Asked for the spec to be re-checked against the Product Requirements for missing requirements and over-engineering;
  five non-essential items are now marked optional (spec §1.1 "Build priority"), so the core is built first.
- Tightened the agent guardrails: more `.env` variants denied, and the reviewer agent limited to the test database.

## Phase 2 — Slice 1A: scaffold, schema, seed, pricing

**What AI did**

- Checked current docs (Context7) for NestJS 12, Prisma 7, Zod 4 and Tailwind v4 before writing config, and
  checked package compatibility. TypeScript is pinned to 6.0 because `typescript-eslint` does not yet support TS 7.
- Built the pricing helpers test-first: failing tests from the spec §4 worked example (26397), the IE half-up
  case (1050 → 242) and a 100% coupon, run red, then implemented.
- Wrote the Prisma schema, the init migration with hand-written `CHECK` constraints, and a Zod-validated,
  idempotent seed.

**AI review pass.** The reviewer sub-agent, a second external review and side agents found issues that were
confirmed (reproduced where possible) before fixing:
- Timestamps without a time zone: in a non-UTC session, a 10-minute expiry read as −290 minutes. Now `timestamptz`.
- Stale compiled `.js` files would have been served by Vite instead of the `.tsx` sources.
- Validation errors did not use the spec's error envelope.
- The coupon category was not snapshotted on orders.
- Pricing code in the shared package contradicted the spec (server-only), and the integration-test setup made
  even pure unit tests need Docker. Both were flagged by side agents.

**Human review notes:**
- Chose to follow the spec over my own prompt and moved pricing into `apps/api`.
- Ran the app myself: `pnpm dev` failed on missing env vars. The AI's smoke test had passed only because it set
  them on the command line; the `.env` path was wrong for the built output.
- Passed both external reviews to the agent with the instruction to verify each claim before fixing it, update
  the spec first and write a failing test first (Example 3).
- Asked for unit and integration tests to be split, so unit tests run without Docker.
- Reviewed the code comments and added a comment rule to `AGENTS.md` (comments explain why, one line where possible).
- Re-checked the slice against the requirements ("simple over complex"): dropped a migration drift check and
  shadow database as over-engineering, kept the DB `CHECK` constraints that protect money and state, and added
  a minimal README.
- Created `.env` myself (the agent is denied access to it). Nothing is committed until I have read `git status`
  and the draft commit message and approved it.

## Phase 3 — Slice 1B: order creation API, integration tests, checkout UI

**What AI did**

- Asked before adding dependencies (BullMQ, ioredis, React Testing Library, jsdom, MSW). It removed one test
  package it had installed without approval. It checked the current BullMQ 6, Nest 12 and MSW 3 docs
  (Context7) before using their APIs.
- Implemented the spec §8 creation flow: idempotency lookup outside the transaction, order header with DB-time
  `expiresAt`, compare-and-set stock decrements in ascending product id, conditional coupon reservation,
  replay on a unique-key race, deadlock retry. The expiry job is enqueued after commit. All errors use the
  §9 envelope, through one exception filter. The spec gained a `ROUTE_NOT_FOUND` code first.
- Wrote failing tests first: unit tests for the error mapping, request hash and transaction retry,
  integration tests named by rule ID (customers, lines, currency, coupons, stock, idempotency, including
  10 concurrent orders for 3 units and 5 concurrent replays holding the coupon and the last unit), and
  checkout component tests with MSW.
- *Honest caveat:* the first batch of integration tests failed only because the module did not exist yet. To
  show they really catch bugs, the agent broke the stock condition and the duplicate-key handling on purpose
  and confirmed that the tests failed (the DB `CHECK` turned overselling into a 500), then restored the code.
- Smoke-tested the running API with curl (201, then a 200 replay, the missing-key 400, CORS preflight). It
  did not click through the UI in a browser.

**AI review pass.** The reviewer sub-agent found no blockers and four real issues. All four were fixed with a
failing test first:
- *Same-key race:* a repeated request whose idempotency lookup just missed the committed original got
  `409 COUPON_ALREADY_USED` instead of a `200` replay, because the coupon was checked before the order header
  insert. Reproduced deterministically by forcing the lookup to miss. Fixed by leaving coupon availability to
  the reservation step, which runs after the insert. Spec §8 was amended first.
- *Redis down:* `POST /orders` hung, because ioredis queued commands while offline. The order was already
  committed, but no response came. Now the connections fail fast and the enqueue has a 2-second timeout:
  the order returns 201 and the reconcile sweep will expire it.
- *Client retries:* the web app made a new Idempotency-Key on every click, so retrying after a lost response
  could create a second order. The key is now kept until the request changes or succeeds.
- *Test pollution:* orphaned delayed jobs piled up in Redis across test runs. Each test app now uses its own
  queue prefix and clears it on close.
- Also fixed: a coupon-snapshot test that could never fail, and a missing race test for orders that list the
  same products in opposite order.

**Human review notes:**
- Approved the dependency list.
- Approved scoping the 1A constraint tests with `WHERE` clauses. Their unscoped `UPDATE`s began failing once
  the new tests committed rows in parallel. AGENTS.md forbids editing a test without approval.
- Ran a second, independent review of the slice and asked the agent to check each finding against the code
  before fixing anything. It confirmed a real checkout bug: "Place order" used the email from 250 ms
  earlier, so the order could go to the previous customer. It also found that preview and creation reported
  errors in a different order, and that queue errors were silently dropped. I chose which findings to fix
  now, which to defer to Slice 2 (lock sort order vs the database collation, a request id in 500 logs) and
  which to leave.
- Decided to keep plain Tailwind v4 instead of adding shadcn/ui, and to leave three minor reviewer nits as
  they are.

## Representative prompts

### Example 1 — Requirement gaps and edge cases (excerpt, lightly condensed)

```text
Resolve all intentionally incomplete requirements as explicit business rules and assumptions:
- VAT: GB = 20%, IE = 23%, applied to post-discount item totals in integer minor units
  (define the exact rounding rule).
- Coupons: expired === false; category === null applies to all items, otherwise only matching-category
  items; max 1 coupon per order; mark the coupon used on order creation/payment and release it on
  expired/refunded.
- Currency mismatch: reject order creation (HTTP 422) if any product lacks a price in the customer's
  orderCurrency.
- Stock: reserve inStock atomically at order creation (respecting allowSellingWhenOutOfStock);
  restore it on expired or refunded.
- Customer counters: increment completedOrdersCount on successful payment and abandonedOrdersCount
  on 10-minute expiration.
Then define the allowed orderStatus / paymentStatus transitions.
```

Outcome: numbered rules R-* in spec §3, a per-line half-up rounding rule with a worked example that doubles as
the first unit-test fixture, and edge cases the prompt did not cover: a failed payment must stay retryable or
stock would never be released; a category coupon matching no item is rejected; backorders make `inStock`
negative so restores stay symmetric.

### Example 2 — Concurrency and BullMQ idempotency audit (excerpt)

Review instructions sent to the read-only reviewer sub-agent before the first commit (drafted by the main agent when I
requested a review):

```text
Check concurrency design soundness: lock-ordering claims (creation vs transitions — could they deadlock?),
Read Committed + conditional UPDATE claims, idempotency-key race handling, the payment-vs-expiry race,
outbox + sweeper durability, and BullMQ specifics (jobId rules, delayed-job removal, job schedulers,
stalled jobs). Verify the worked pricing example by hand. Flag anything technically wrong or over-claimed,
with file:line, a concrete failure scenario and a fix.
```

Outcome: see "AI review pass" above. The idempotency ordering bug and the BullMQ `jobId` dedup traps were fixed
in the spec before any code was written.

### Example 3 — Verifying review findings before fixing them (excerpt)

```text
Two reviews of the uncommitted Slice 1A found the issues below. For each one, first check the claim against
the code and spec. If a finding is wrong, say why and skip it. Then fix it: update the spec first if behaviour
changes, then write a failing test, watch it fail for the right reason, then change the code.
...
Done means: run pnpm typecheck && pnpm lint && pnpm test and paste the real output; apply the migration to the
local Postgres; run the seed twice in a row without errors; run the reviewer agent on the changes.
Tell me anything you didn't verify.
```

Outcome: every finding was confirmed first. The time-zone bug was reproduced in Postgres (−290 minutes) before
the schema changed. The spec was updated before the coupon-category column was added, and each fix came with a
failing test. A second reviewer pass then strengthened the constraint tests.

### Example 4 — Slice 1B kickoff (excerpt)

```text
Read .claude/handoff.md, AGENTS.md, CLAUDE.md, and docs/specs/orders-module.md. Let's implement Slice 1B:
Orders Creation API, DB Integration Tests, and Checkout UI so we can run the app locally and place real
orders in the browser. Follow strict Red-Green TDD for the API business rules and do NOT commit
automatically.
- Enforce the exact §8 creation flow ... Handle P2002 idempotency races cleanly.
- Integration tests covering [R-CUS-1..2], [R-ORD-1..4], [R-CUR-1], [R-CPN-1..8], [R-STK-1..2], [R-IDM-1]
  (sequential + concurrent replay with coupon & last unit of stock) ...
- Run @reviewer on the Slice 1B diff (focusing on §8 lock ordering, idempotency race handling, and error
  codes), fix any blockers, update .claude/handoff.md ...
```

Outcome: see Phase 3. The reviewer's same-key race finding was a gap in the spec, not only in the code, so the
spec changed before the fix.
