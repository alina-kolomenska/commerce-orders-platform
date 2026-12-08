# AI-Assisted Development

I used Claude Code (Claude Opus 5.5) in the terminal throughout. I treated its output as a draft: I reviewed
the spec, decisions and code, ran the app myself, and approved every commit.

**Guardrails.** Project rules live in `AGENTS.md` / `CLAUDE.md`: spec first, test first, money in integer
minor units, one lock order. Read/Edit of `.env` files is denied, and the agent must ask before
`git commit`/`git push` and before adding dependencies. A separate read-only `reviewer` agent
(`.claude/agents/reviewer.md`) audits money, stock, state and job code before each commit. I worked in one
vertical slice per session, with a written hand-off between sessions.

## Slices

1. **Spec and harness:** requirement gaps closed as numbered rules (`docs/specs/orders-module.md`), project
   rules, reviewer agent, commit approval gate.
2. **Scaffold:** pnpm monorepo, Prisma schema with DB `CHECK` constraints, Zod-validated seed, integer pricing
   (the spec §4 worked example was the first test).
3. **Order creation:** preview and creation per spec §8 (idempotency before reservations, stock and coupon
   compare-and-set, deadlock retry), checkout UI.
4. **Lifecycle:** payments, refunds, BullMQ worker (expiry, email outbox with retries, reconcile sweep), orders
   list and detail UI.
5. **Hardening and submission:** race tests, UI error and in-flight states, fixes from my browser testing,
   README, then a check against the brief and a full manual test run.

## How AI supported each stage

**Analysing requirements and planning.** I had the AI list the gaps in the requirements, and I decided how to
close them: VAT and rounding, discount before VAT, the coupon lifecycle, currency mismatch, when stock is
reserved, what the customer counters mean, and payment racing the 10-minute expiry. Every rule in the spec
has an ID (`R-PAY-4`), and assumptions are marked **(A)**. The AI also challenged my own brief: if a failed
payment were final, its stock would never be released, so failed payments stay retryable until expiry.

**Research.** Before writing code against NestJS, Prisma 7, BullMQ, Zod 4 and Tailwind 4, it looked up current
documentation (Context7), then checked behaviour in the installed source. For example, BullMQ's `add()`
silently ignores an existing job id, which shaped the job retention and the sweep.

**Implementing.** Each slice went spec rule → failing test named after the rule → code. Integration tests run
against real Postgres and Redis, including races: two orders for the last unit, two orders with the same
coupon, payment vs expiry just before and after the deadline, two simultaneous refunds. Race tests that passed
at once were proved by breaking each guard on purpose (row lock, stock condition, coupon compare-and-set) and
watching them fail.

**Reviewing and validating.** After each slice the reviewer agent audited the diff against the spec. I also
pasted outside reviews with "verify this": the agent checked each claim in the code first, and said so when a
finding was wrong, already fixed or a matter of judgement. "Done" always meant the real output of
`pnpm typecheck && pnpm lint && pnpm test`, plus a list of what was not verified.

At the end it checked the submission against the brief (which added the production architecture,
scaling, assumptions and production-readiness sections to the README), then wrote and ran a manual test plan:
API and database checks with curl and psql, the UI in headless Chromium at 360, 768 and 1280 px, and outages
with a 1-minute payment window (worker stopped, Redis stopped, Redis wiped). Every check passed except one whose
expected text in the plan was wrong; the app was right. The run found only wording issues, each fixed with a
test first. The test scripts were throwaway and are not in the repo.

**Finding and correcting issues.** The catches I value most:

- *Idempotency (design, before code):* the first creation flow reserved stock before checking the key, so a
  retried request would have failed instead of returning the order.
- *Same-key coupon race:* a retry that just missed the committed original got `409 COUPON_ALREADY_USED`
  instead of a `200` replay. Coupon availability is now checked only after the header insert.
- *Redis down:* `POST /orders` hung while ioredis queued commands, although the order was committed. Producers
  now fail fast and the reconcile sweep catches up.
- *Lost email:* a notification whose BullMQ job had already failed could never be re-sent, because `add()`
  ignores an existing job id. The sweep now calls `job.retry()`.
- *Client idempotency key:* the web app made a new `Idempotency-Key` on every click, so retrying after a lost
  response could create a second order. The key is now kept until the request changes or the order succeeds.
- *Stale customer:* "Place order" could use the email from 250 ms earlier and order for the previous customer.
- *Time zones:* timestamps without a zone made a 10-minute expiry read as −290 minutes; now `timestamptz`.
- *Tests that could not fail one way:* a payment-vs-expiry loop never reached its "paid" branch, and an
  email-filter test was blind to double escaping. Both were rewritten.

When behaviour changed, the spec changed first: idempotency before reservations, `timestamptz`, the email
retry and sweep details, the partial email filter, and how checkout handles a rejected coupon.

## Where I corrected or overrode the AI

- Moved pricing out of the shared package because the spec said server-only, kept plain Tailwind instead of
  a component library, and chose Node 24 LTS.
- Ran the app myself and found what its checks missed: a wrong `.env` path that its smoke test hid by setting
  variables on the command line, a React crash that showed only in a real browser, and a cart that was hard
  to reach on mobile (now a slide-in panel).
- Had the agent remove a test package it had installed without approval.
- Tested each slice in the browser and sent back what tests could not see: a flickering status line, line
  prices that already included VAT, headers in different places, and a Checkout header taller than the
  other pages on phones.
- Asked for the seeded coupons as pills under the coupon field that only fill in the code, so a reviewer does
  not need the README open to try them; Apply still applies it.
- Chose which review findings to fix and which to record as known limitations, and marked five non-essential
  features optional in spec §1.1 so the core came first (two of them were built in the end).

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

Outcome: numbered rules in spec §3 and a per-line half-up rounding rule, whose worked example (total 26397)
became the first unit test.

**2. Verifying review findings before fixing them**

```text
Two reviews found the issues below. For each one, first check the claim against the code and spec.
If a finding is wrong, say why and skip it. Otherwise update the spec first if behaviour changes, write a
failing test, watch it fail for the right reason, then change the code.
Done means: pnpm typecheck && pnpm lint && pnpm test with the real output. Tell me anything you didn't verify.
```

Outcome: every finding was confirmed before any change; some were spec gaps, so the spec changed first.

**3. Slice kickoff**

```text
Read .claude/handoff.md, AGENTS.md and the spec. Implement Slice 2 with strict Red-Green TDD; do NOT commit.
Follow §8 lock ordering (order → products → coupon → customer); handle the payment-vs-expiry boundary
inside the locked transaction; write the email outbox row in the payment transaction and enqueue after commit.
Run @reviewer on the diff, fix blockers, then show me how to test the full lifecycle in the browser.
```

Outcome: no blockers and three real gaps, including the lost-email case above.

**4. Checking the submission and testing it by hand**

```text
verify this: [pasted review: production architecture, assumptions, production readiness and scaling
missing or partly done]
write a full plan for manual test
could you also test using your list? do you need access to the playwright on chrome devtools?
```

Outcome: the agent confirmed most of the review, corrected two points and found one gap the review had missed. It
asked before installing Playwright (in a scratch folder only) and before changing my running setup, and passed
test settings as environment variables instead of editing `.env`.
