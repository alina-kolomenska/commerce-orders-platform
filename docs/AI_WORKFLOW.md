# AI-Assisted Development

I used Claude Code (Claude Opus 5.5) in the terminal throughout. I treated its output as a draft: I reviewed
the spec, decisions and code, ran the app myself, and approved every commit.

**Guardrails.** Project rules live in `AGENTS.md` / `CLAUDE.md` (spec first, test first, money in integer minor
units, lock order). The agent cannot read `.env` files and must ask before `git commit`/`git push`. It may not
add dependencies without my approval. A separate read-only `reviewer` agent (`.claude/agents/reviewer.md`)
audits money, stock, state and job code before each commit. I worked in one vertical slice per session, with
a written hand-off between sessions.

## Slices at a glance

1. **Spec and harness** — requirement gaps closed as numbered rules (`docs/specs/orders-module.md`), project
   rules, read-only reviewer agent, commit approval gate.
2. **Slice 1A: scaffold** — pnpm monorepo, Prisma schema with DB `CHECK` constraints, Zod-validated seed,
   integer pricing domain (spec §4 worked example as the first test).
3. **Slice 1B: order creation** — preview and creation per spec §8 (idempotency before reservations, stock
   and coupon compare-and-set, unique-key replay, deadlock retry), checkout UI.
4. **Slice 2: lifecycle** — payments, refunds, BullMQ worker (expiry, email outbox with retries, reconcile
   sweep), orders list and detail UI.
5. **Slice 3: hardening and submission** — a dedicated race suite (last unit of stock, same coupon, payment
   vs expiry just after and before `expiresAt`, double refund), UI error and in-flight states, then fixes
   from my own browser testing (partial email filter, coupon and line-price display, shared sticky header),
   README.

## How AI supported each stage

**Analysing requirements and planning.** I had the AI list the gaps in the requirements, and I decided
how to close them: VAT and rounding, discount before VAT, the coupon lifecycle, currency mismatch, when stock
is reserved, what the customer counters mean, and payment racing the 10-minute expiry. The result is
`docs/specs/orders-module.md`. Every rule has an ID (`R-PAY-4`), assumptions are marked **(A)**, and open
product questions are listed. The AI also challenged parts of my own brief. If a failed payment were final,
its stock would never be released, so failed payments are retryable until expiry. A category coupon that
matches no item is rejected rather than used up for nothing.

**Research.** Before writing config or code against NestJS 12, Prisma 7, BullMQ 6, Zod 4, MSW 3 and Tailwind 4,
it looked up current documentation (Context7). It then checked library behaviour in the installed source. In
BullMQ, `add()` silently ignores an existing job id, `attemptsMade` counts only finished attempts, and
`disconnect()` waits for a ready connection. The database collation sorts ids differently from JavaScript,
which matters for lock order.

**Implementing.** Each slice followed the same order: spec rule, failing test named after the rule, then code.
Integration tests run against real Postgres and Redis, including races (`test/integration/concurrency.test.ts`
and others): two orders for the last unit, two orders with the same coupon, a payment racing the expiry
handler just after and before `expiresAt`, two simultaneous refunds, 10 orders for 3 units and four simultaneous
payments. Each new race test was checked by breaking its guard on purpose (order row lock, stock condition,
coupon compare-and-set, the "not due yet" check) and watching it fail. Background jobs run in a separate
worker process, so expiry and emails do not depend on the browser.

**Reviewing and validating.** After each slice, the reviewer agent audited the diff against the spec. I also
ran a second, independent review and asked the agent to confirm each finding in the code before fixing it,
updating the spec first when behaviour changed. Done means the real output of
`pnpm typecheck && pnpm lint && pnpm test`, plus a list of anything not verified. In Slice 3 I pasted several
outside reviews with "verify this": the agent checked each finding in the code first, and some turned out to
be wrong, already fixed or a matter of judgement, which it said instead of changing code.

**Finding and correcting issues.** Examples, each fixed with a failing test first:

- *Design, before any code:* the original creation flow reserved stock and the coupon before checking the
  idempotency key, so a retried request would have failed instead of returning the order. Fixed in the spec.
- *Time zones:* timestamps without a time zone made a 10-minute expiry read as −290 minutes in a non-UTC
  session. Reproduced in Postgres; now `timestamptz`.
- *Worker start-up with Redis down (second review):* the worker hung at start-up instead of exiting, worse
  than the review had reported. It now starts, registers its scheduler in the background and shuts down
  within a bounded time.
- *Checkout:* "Place order" could use the email from 250 ms earlier and order for the previous customer.

## Key reviewer catches

The read-only `reviewer` agent audited every slice that touched money, stock or state. Findings I count as
the most valuable, each reproduced and fixed with a failing test first:

- *Same-key coupon race (1B):* a retried request whose idempotency lookup just missed the committed original
  got `409 COUPON_ALREADY_USED` instead of a `200` replay, because coupon availability was checked before the
  order header insert. Reproduced by forcing the lookup to miss; now only the reservation step (after the
  insert) checks it.
- *Redis down (1B):* `POST /orders` hung because ioredis queued commands while offline, although the order
  was already committed. Producers now fail fast with a 2-second enqueue timeout, and the reconcile sweep
  catches up.
- *Client `Idempotency-Key` reuse (1B):* the web app made a new key on every click, so retrying after a lost
  response could create a second order. The key is now kept until the request changes or succeeds.
- *Lost email after a failed job (2):* a notification whose BullMQ job had already failed could never be
  re-sent, because `add()` ignores an existing job id. The sweep now calls `job.retry()` on it.
- *README contradicting the code (3):* the first README listed the DB `CHECK` on valid status pairs as not
  built, although the migration has it and a test covers it.
- *A race test that could not fail one way (3):* the payment-vs-expiry loop never reached its "paid" branch,
  because the deadline had always passed by the time either side took the lock. It became two fixed-timing
  tests, one where the expiry wins and one where the payment wins.
- *A test blind to double escaping (3):* the email-filter test only checked that `%`, `_` and `\` match
  nothing, so escaping them twice would also pass. A positive case now finds an email containing them.

## Spec amendments

The spec changed before the code each time behaviour changed:

- §8 order creation: idempotency lookup before any reservation (found before any code existed); coupon
  availability checked only by the reservation step after the header insert (same-key race).
- §6: `timestamptz` for all timestamps, coupon category snapshot on the order, documented DB guards.
- §9: `ROUTE_NOT_FOUND` added to the error catalogue.
- §7: configurable email backoff, send timeout (`EMAIL_SEND_TIMEOUT_MS`) and reconcile interval; sweep revives
  failed-set jobs and pages by keyset so rows that keep failing cannot hide newer ones.
- §8 time: one `clock_timestamp()` read after the order lock drives the expiry check and every written
  timestamp.
- R-PAY-1: "every accepted attempt" is recorded; rejected `409` attempts are not.
- §1.1: five non-essential items marked optional so the core was built first.
- R-MGT-1 / §9 (Slice 3): the orders list filters by any part of the email, case-insensitively, with LIKE
  wildcards matched literally. The brief asks only for a list, so the filters are our addition.
- §10 (Slice 3): a coupon the preview rejects is shown as "not applied" and the order is quoted and placed
  without it (my product decision: the customer sees the full price before ordering); an unpaid order past
  its deadline is shown as expired until the worker records it.

## Where I corrected or overrode the AI

- Moved pricing out of the shared package because the spec said server-only, even though my own prompt said
  otherwise. Kept plain Tailwind instead of adding a component library. Chose Node 24 LTS over Node 26.
- Ran the app myself and found what the agent's checks missed. `pnpm dev` failed because the `.env` path was
  wrong; its smoke test had passed only because it set the variables on the command line. A React crash
  (`useEffect` returning the Promise from `scrollTo`) showed up only in a real browser. On mobile, the cart at
  the bottom of the page was hard to reach, so it became a slide-in panel. I also corrected visual details the
  agent had considered finished: a label wrapping onto two lines, the outline on the filter inputs, and the
  dropdown arrow sitting against the edge.
- Had the agent remove a test package it had installed without approval.
- Questioned putting rule IDs in test names. I kept them, but only for business-rule tests.
- Chose which review findings to fix, which to defer and which to leave, and recorded the rest as known
  limitations.
- Tested Slice 3 in the browser and sent back what the tests could not see: a flickering status line, an
  expired-coupon state that asked for an email again, line prices that already included VAT, headers in
  different places, and an order shown as expired on its page but pending in the list. The last one turned
  out to be my local setup: only the API was running, without the worker, so nothing was ever expired.
- Cut over-engineering after re-checking each slice against the requirements: a migration drift check, and
  five features marked optional in spec §1.1.

An honest caveat: some integration tests first failed only because the module did not exist yet. To show
they catch real bugs, the agent broke the stock condition and the duplicate-key handling on purpose, watched
the tests fail, then restored the code. One of its worker tests also rested on a wrong assumption (that the
worker sets the retry backoff, when the producer does); it was corrected before it ever passed.

In Slice 3 the new race tests passed on their first run, because they test behaviour that already existed. To
show they can fail, the agent broke each guard in turn (the order row lock, the stock condition, the coupon
compare-and-set, the "not due yet" check), watched the matching test fail, then restored the code. A committed
checkout test turned out to be flaky under load: its mock recorded request bodies in the order they were read,
not sent; only the mock changed.

## Representative prompts (excerpts)

**1. Turning gaps into rules**

```text
Resolve all intentionally incomplete requirements as explicit business rules and assumptions:
- VAT: GB = 20%, IE = 23%, applied to post-discount item totals in integer minor units
  (define the exact rounding rule).
- Coupons: expired === false; category === null applies to all items, otherwise only matching-category
  items; max 1 coupon per order; reserve on creation, release on expired/refunded.
- Stock: reserve inStock atomically at order creation (respecting allowSellingWhenOutOfStock).
Then define the allowed orderStatus / paymentStatus transitions.
```

Outcome: numbered rules in spec §3, and a per-line half-up rounding rule. Its worked example (total 26397)
became the first unit test. The AI also added cases the prompt missed: failed payments stay retryable, and
backorders allow negative stock so restores stay symmetric.

**2. Verifying review findings before fixing them**

```text
Two reviews found the issues below. For each one, first check the claim against the code and spec.
If a finding is wrong, say why and skip it. Otherwise update the spec first if behaviour changes, write a
failing test, watch it fail for the right reason, then change the code.
Done means: pnpm typecheck && pnpm lint && pnpm test with the real output. Tell me anything you didn't verify.
```

Outcome: all findings were confirmed before any change. Some turned out to be spec gaps, not only code bugs,
so the spec changed first.

**3. Slice kickoff (payments, expiry worker, email outbox, refunds)**

```text
Read .claude/handoff.md, AGENTS.md and the spec. Implement Slice 2 with strict Red-Green TDD; do NOT commit.
Follow §8 lock ordering (order → products → coupon → customer); handle the payment-vs-expiry boundary
inside the locked transaction; write the email outbox row in the payment transaction and enqueue after commit.
Run @reviewer on the diff (lock ordering, race safety, outbox durability, worker idempotency), fix blockers,
then show me how to test the full lifecycle in the browser and the draft commit message.
```

Outcome: the reviewer found no blockers and three real gaps, including the lost-email case above. Testing in
the browser afterwards surfaced the `scrollTo` crash and the mobile layout issues.

**4. Final slice: race tests, UI polish, submission docs**

```text
Let's complete Slice 3: concurrency race tests, UI polish and submission documentation.
Do NOT commit automatically; present git status and a draft Conventional Commit message at the end.
- Race tests against real PostgreSQL with Promise.all: two orders for the last unit of stock, two orders with
  the same coupon, payment vs the expiry handler at expiresAt, two simultaneous refunds.
- Audit Checkout, Orders and Order detail for loading/empty/error states, disabled states while mutations
  are in flight, and narrow viewports. Fix rough edges without over-engineering.
- README (quick start, architecture diagram, design decisions, UI scenarios) and this workflow log.
- Run pnpm typecheck && pnpm lint && pnpm test, then @reviewer for a final audit.
```

Outcome: the race tests passed at once and were proved by breaking each guard. The final audit found the
README claim and the never-paid race branch above. My own browser testing then drove several more rounds
(coupon display, line prices, overdue orders, partial email filter, sticky header), each checked with a test
first.
