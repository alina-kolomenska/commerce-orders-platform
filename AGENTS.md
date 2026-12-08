# AGENTS.md — commerce-orders-platform

Orders module for an e-commerce platform. Spec-Driven + Test-Driven.
Source of truth: `docs/specs/orders-module.md` (rules have IDs like `R-PRC-2`). Read it before any change;
if behaviour must change, update the spec first, then tests, then code.

## Monorepo (pnpm workspaces)
- `apps/api` — NestJS HTTP API (`src/main.ts`) + BullMQ worker process (`src/worker.ts`), Prisma schema, migrations, seed.
- `apps/web` — React 19 SPA (Vite).
- `packages/shared` — Zod schemas (API contracts), inferred types, money/VAT constants. No Node/DOM-only code.

## Commands (repo root; all three must pass before proposing a commit)
- `pnpm typecheck` — `tsc --noEmit` in every workspace
- `pnpm lint` — ESLint (flat config) + Prettier check
- `pnpm test` — Vitest unit + integration (integration needs `docker compose up -d`)
- `pnpm test:unit` — unit tests only, no Docker needed
- One workspace: `pnpm --filter @orders/api test -- <pattern>`
- Local run: `docker compose up -d && pnpm db:migrate && pnpm db:seed && pnpm dev`

## Tech stack
- Node.js 24 LTS (`.nvmrc`; root `package.json` `engines.node: ">=24"`), TypeScript `strict`
  (+ `noUncheckedIndexedAccess`), pnpm workspaces, Vitest.
- API: NestJS, Prisma, PostgreSQL, Redis + BullMQ.
- Web: React 19, Vite, TanStack Query, Tailwind CSS (plain, no component library).
- Contracts: Zod in `packages/shared`, used by both API validation and web client parsing.

## Core invariants (never violate; reviewer agent checks these)
1. **Money is integer minor units.** Prices, discounts, VAT and totals are integers (`gbpMinor`/`eurMinor`,
   `*Minor` fields). No floats, no `toFixed`, no division without the spec's rounding helper. Rates are integer
   basis points. Convert to major units only for display in the web app.
2. **Concurrency safety.** Stock reservation (`inStock`), coupon reservation and order state transitions
   (`pending → paid | failed | expired`, `failed → paid | expired`, `paid → refunded`) run inside one DB
   transaction with row locks or conditional (compare-and-set) updates. Every transition is idempotent:
   replaying it never double-restores stock, double-releases coupons or double-counts customer counters.
   Email delivery is at-least-once with an idempotency key (spec R-EML-4a); never claim exactly-once.
3. **Background resilience.** 10-minute order expiration and confirmation emails run in the worker via
   BullMQ, persisted in Redis/Postgres, and survive restarts. They never depend on an open browser or on the
   HTTP request that triggered them. The DB is the source of truth; a sweeper reconciles missed jobs.
4. **TDD Iron Law.** Write a failing test first, watch it fail for the right reason, then implement.
   Never edit, skip or weaken a test to make failing code pass; if a test is wrong, say so and get approval.

## Conventions
- Validate every external input with Zod at the boundary; trust nothing from the client (prices, totals).
- Errors use the envelope `{ error: { code, message, details? } }` with codes from spec §9.
- Tests for spec business rules put the rule ID in the name, e.g. `it('[R-STK-1] rejects when stock is
  insufficient')`. Plumbing tests (config, health checks, wiring) and
  display-only UI tests (wording, layout) don't need one.
- No new dependencies without asking the user first.
- Comments explain *why* (a non-obvious constraint, a spec rule ID, a workaround), never *what* the code
  already says. Keep them to one line where possible; no planning notes or TODOs without an issue.
  Don't edit comments in applied migrations (it changes their checksum).

## Git & commit hygiene
- Conventional Commits: `docs:`, `chore:`, `feat:`, `test:`, `fix:`, `refactor:`. Small, atomic commits,
  one logical slice each (a failing test and its implementation may share a `feat:` commit).
- Never add AI co-author or attribution trailers (no `Co-Authored-By: Claude`, no "Generated with").
- **Strict approval gate:** NEVER run `git commit` or `git push` without explicit user approval in the
  current conversation. First show `git status`, the staged file list and the exact draft commit message,
  then wait for a "yes". Approval for one commit does not carry over to the next.
- Never commit secrets (`.env*` except `.env.example`) or anything under `.local/`.
