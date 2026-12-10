// @vitest-environment jsdom
import { type ListOrdersResponse, type OrderSummary } from '@orders/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OrdersPage } from './OrdersPage.js';

const summary = (n: number, overrides: Partial<OrderSummary> = {}): OrderSummary => ({
  id: `6f1c2a4e-1b2c-4d3e-8f90-00000000000${n}`,
  customerEmail: 'alice@example.co.uk',
  currency: 'GBP',
  totalMinor: 26397,
  orderStatus: 'pending',
  paymentStatus: 'pending',
  createdAt: '2026-12-05T12:00:00.000Z',
  expiresAt: '2026-12-05T12:10:00.000Z',
  itemCount: 2,
  ...overrides,
});

const requests: URLSearchParams[] = [];
let respond: (params: URLSearchParams) => ListOrdersResponse = () => ({ items: [], nextCursor: null });

const server = setupServer(
  http.get('*/api/orders', ({ request }) => {
    const params = new URL(request.url).searchParams;
    requests.push(params);
    return HttpResponse.json(respond(params));
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  requests.length = 0;
});
afterAll(() => server.close());

function renderOrders() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <OrdersPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('OrdersPage', () => {
  it('[R-MGT-1] lists id, email, both status badges, formatted total and created time, linking to the detail', async () => {
    respond = () => ({
      items: [
        summary(1, { paymentStatus: 'paid', orderStatus: 'confirmed' }),
        summary(2, { currency: 'EUR', totalMinor: 1292, customerEmail: 'siobhan@example.ie' }),
      ],
      nextCursor: null,
    });
    renderOrders();

    const rows = await screen.findAllByRole('article');
    expect(rows).toHaveLength(2);
    const first = rows[0]!;
    expect(within(first).getByText('6f1c2a4e')).toBeTruthy();
    expect(within(first).getByText('alice@example.co.uk')).toBeTruthy();
    expect(within(first).getByText('paid', { selector: '[data-badge="payment"]' })).toBeTruthy();
    expect(within(first).getByText('confirmed', { selector: '[data-badge="order"]' })).toBeTruthy();
    expect(within(first).getByText('£263.97')).toBeTruthy();
    expect(within(first).getByText(/5 Dec 2026/)).toBeTruthy();
    expect(within(rows[1]!).getByText('€12.92')).toBeTruthy();
    expect(within(first).getByRole('link').getAttribute('href')).toBe(`/orders/${summary(1).id}`);
  });

  it('an unpaid order past expiresAt shows as expired/cancelled until the worker records it', async () => {
    const past = new Date(Date.now() - 1_000).toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
    respond = () => ({
      items: [summary(1, { paymentStatus: 'failed', expiresAt: past }), summary(2, { expiresAt: future })],
      nextCursor: null,
    });
    renderOrders();

    const [overdue, open] = await screen.findAllByRole('article');
    expect(within(overdue!).getByText('expired', { selector: '[data-badge="payment"]' })).toBeTruthy();
    expect(within(overdue!).getByText('cancelled', { selector: '[data-badge="order"]' })).toBeTruthy();
    expect(within(open!).getByText('pending', { selector: '[data-badge="payment"]' })).toBeTruthy();
  });

  it('shows how many products an order has, on its own line under the date', async () => {
    respond = () => ({
      items: [summary(1, { itemCount: 1 }), summary(2, { itemCount: 3 })],
      nextCursor: null,
    });
    renderOrders();

    const [one, three] = await screen.findAllByRole('article');
    expect(within(one!).getByText('1 product')).toBeTruthy();
    expect(within(three!).getByText('3 products')).toBeTruthy();
    expect(within(one!).getByText(/5 Dec 2026/).textContent).not.toMatch(/product/);
  });

  it('[R-MGT-1] filters by payment status and customer email', async () => {
    respond = () => ({ items: [summary(1)], nextCursor: null });
    const user = renderOrders();
    await screen.findAllByRole('article');

    await user.selectOptions(screen.getByLabelText(/payment status/i), 'failed');
    await waitFor(() => expect(requests.at(-1)?.get('paymentStatus')).toBe('failed'));

    await user.type(screen.getByLabelText(/customer email/i), 'alice@example.co.uk');
    await waitFor(() => expect(requests.at(-1)?.get('email')).toBe('alice@example.co.uk'));
  });

  it('[R-MGT-1] filters by part of an email', async () => {
    respond = () => ({ items: [summary(1)], nextCursor: null });
    const user = renderOrders();
    await screen.findAllByRole('article');

    await user.type(screen.getByLabelText(/customer email/i), ' Ali');
    await waitFor(() => expect(requests.at(-1)?.get('email')).toBe('ali'));
  });

  it('[R-MGT-1] loads the next page with the cursor', async () => {
    respond = (params) =>
      params.get('cursor') === 'next-1'
        ? { items: [summary(2)], nextCursor: null }
        : { items: [summary(1)], nextCursor: 'next-1' };
    const user = renderOrders();
    await screen.findAllByRole('article');

    await user.click(screen.getByRole('button', { name: /load more/i }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: /load more/i })).toBeNull();
  });

  it('shows cards up to lg (two-sided from sm) and switches to table columns from lg', async () => {
    respond = () => ({ items: [summary(1)], nextCursor: null });
    renderOrders();

    // jsdom applies no CSS, so this checks the breakpoint variants that switch the layout.
    const [row] = await screen.findAllByRole('article');
    const list = row!.parentElement!;
    const header = list.previousElementSibling!;
    // At md the table's fixed columns leave the email ~50px, so no layout switch may happen there.
    for (const el of [row!, list, header, ...Array.from(row!.querySelectorAll('*'))]) {
      expect(el.getAttribute('class') ?? '').not.toMatch(/(^|\s)md:(grid|flex|contents|hidden|block)(\s|$)/);
    }
    expect(row!.className).toMatch(/(^|\s)lg:grid(\s|$)/);
    expect(header.className).toMatch(/(^|\s)lg:grid(\s|$)/);

    expect(row!.className).toMatch(/(^|\s)sm:flex(\s|$)/);
    const [left, right, ...rest] = Array.from(row!.children) as HTMLElement[];
    expect(rest).toHaveLength(0);
    expect(within(left!).getByRole('link')).toBeTruthy();
    expect(within(left!).getByText('alice@example.co.uk')).toBeTruthy();
    expect(left!.querySelectorAll('[data-badge]')).toHaveLength(2);
    expect(within(right!).getByText('£263.97')).toBeTruthy();
    expect(within(right!).getByText(/5 Dec 2026/)).toBeTruthy();
    expect(right!.className).toMatch(/(^|\s)sm:text-right(\s|$)/);
    // Both sides dissolve into the table's six columns from lg.
    expect(left!.className).toMatch(/(^|\s)lg:contents(\s|$)/);
    expect(right!.className).toMatch(/(^|\s)lg:contents(\s|$)/);
  });

  it('shows an empty state', async () => {
    respond = () => ({ items: [], nextCursor: null });
    renderOrders();
    expect(await screen.findByText(/no orders/i)).toBeTruthy();
  });

  it('tells "no orders yet" apart from "no orders match the filters"', async () => {
    respond = () => ({ items: [], nextCursor: null });
    const user = renderOrders();
    expect(await screen.findByText(/no orders yet/i)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText(/payment status/i), 'refunded');
    expect(await screen.findByText(/no orders match these filters/i)).toBeTruthy();
  });

  it('keeps the loaded rows when the next page fails, and can try again', async () => {
    let failNext = true;
    server.use(
      http.get('*/api/orders', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        if (cursor === null) return HttpResponse.json({ items: [summary(1)], nextCursor: 'next-1' });
        if (failNext)
          return HttpResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500 });
        return HttpResponse.json({ items: [summary(2)], nextCursor: null });
      }),
    );
    const user = renderOrders();
    await screen.findAllByRole('article');

    await user.click(screen.getByRole('button', { name: /load more/i }));
    await screen.findByRole('alert');
    expect(screen.getAllByRole('article')).toHaveLength(1);

    failNext = false;
    await user.click(screen.getByRole('button', { name: /load more/i }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers to try again after the list fails to load', async () => {
    let failing = true;
    server.use(
      http.get('*/api/orders', () =>
        failing
          ? HttpResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500 })
          : HttpResponse.json({ items: [summary(1)], nextCursor: null }),
      ),
    );
    const user = renderOrders();
    await screen.findByRole('alert');

    failing = false;
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findAllByRole('article')).toHaveLength(1);
  });

  it('shows an error state', async () => {
    server.use(
      http.get('*/api/orders', () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
          { status: 500 },
        ),
      ),
    );
    renderOrders();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/internal server error/i);
  });
});
