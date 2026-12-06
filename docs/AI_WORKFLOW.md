# AI-Assisted Development

I used Claude Code (Claude Opus 5.5) in the terminal throughout. I treated its output as a draft: I reviewed
the spec, decisions and code, ran the app myself, and approved every commit.

**Guardrails.** Project rules live in `AGENTS.md` / `CLAUDE.md` (spec first, test first, money in integer minor
units, lock order). The agent cannot read `.env` files and must ask before `git commit`/`git push`. It may not
add dependencies without my approval. A separate read-only `reviewer` agent (`.claude/agents/reviewer.md`)
audits money, stock, state and job code before each commit. I worked in one vertical slice per session, with
a written hand-off between sessions.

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
Integration tests run against real Postgres and Redis, including races: 10 orders for 3 units of stock, a
payment racing the expiry job, and four simultaneous payments. Background jobs run in a separate worker
process, so expiry and emails do not depend on the browser.

**Reviewing and validating.** After each slice, the reviewer agent audited the diff against the spec. I also
ran a second, independent review and asked the agent to confirm each finding in the code before fixing it,
updating the spec first when behaviour changed. Done means the real output of
`pnpm typecheck && pnpm lint && pnpm test`, plus a list of anything not verified.

**Finding and correcting issues.** Examples, each fixed with a failing test first:

- *Design, before any code:* the original creation flow reserved stock and the coupon before checking the
  idempotency key, so a retried request would have failed instead of returning the order. Fixed in the spec.
- *Time zones:* timestamps without a time zone made a 10-minute expiry read as −290 minutes in a non-UTC
  session. Reproduced in Postgres; now `timestamptz`.
- *Redis outages:* the API hung while Redis was down, because ioredis queues commands while offline. Later
  the worker hung at start-up in the same situation; this was worse than the review had reported, since it hung
  rather than exited. Both now carry on, and the reconcile sweep catches up afterwards.
- *Lost emails:* a notification whose queue job had already failed could never be re-sent, because BullMQ
  ignores the re-add. The sweep now retries that job.
- *Checkout:* "Place order" could use the email from 250 ms earlier and order for the previous customer.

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
- Cut over-engineering after re-checking each slice against the requirements: a migration drift check, and
  five features marked optional in spec §1.1.

An honest caveat: some integration tests first failed only because the module did not exist yet. To show
they catch real bugs, the agent broke the stock condition and the duplicate-key handling on purpose, watched
the tests fail, then restored the code. One of its worker tests also rested on a wrong assumption (that the
worker sets the retry backoff, when the producer does); it was corrected before it ever passed.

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
