---
paths:
  - "apps/web/**"
---

# Web rules (apps/web)

- **Data:** all server state through TanStack Query (one query-key factory per resource). Mutations
  invalidate or update affected queries; no server data copied into `useState`. Parse responses with the
  Zod schemas from `@orders/shared`.
- **Server is authoritative:** never calculate prices, VAT, discounts or totals in the browser. Show what
  `POST /orders/preview` and `GET /orders/:id` return. Only formatting happens client-side.
- **Money display:** one helper (`formatMinor(amountMinor, currency)` using `Intl.NumberFormat`). Always label
  prices as excl. VAT in the catalogue; order views show subtotal, discount (with coupon code and %),
  net, VAT (with rate and country), and total payable.
- **Order actions:** render buttons only from the order's `allowedActions`. Payment simulation offers
  "Simulate successful payment" and "Simulate failed payment"; show payment attempt history and a countdown
  to `expiresAt` while payable. Disable buttons while a mutation is in flight (no double submit) and send
  a fresh `Idempotency-Key` per order submission.
- **Async email status:** show each notification's status (`pending`, `retrying`, `sent`, `failed`) with
  attempt count and last error; poll (`refetchInterval`) only while a notification or expiry is in flight.
- **Errors:** map API error `code`s to clear, specific messages (e.g. insufficient stock names the product).
  Every query has loading, empty and error states.
- **Responsive & accessible:** mobile-first Tailwind; layouts work from 360px to desktop (tables collapse to
  cards on small screens). Plain Tailwind (no component library), semantic HTML, labelled inputs, visible focus.
- **Tests:** Vitest + React Testing Library for components with logic (checkout, order actions, status
  badges); mock the API at the fetch layer (MSW), not individual hooks.
