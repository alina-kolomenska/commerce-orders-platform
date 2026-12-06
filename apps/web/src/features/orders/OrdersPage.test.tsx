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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

  it('[R-MGT-1] filters by payment status and customer email', async () => {
    respond = () => ({ items: [summary(1)], nextCursor: null });
    const user = renderOrders();
    await screen.findAllByRole('article');

    await user.selectOptions(screen.getByLabelText(/payment status/i), 'failed');
    await waitFor(() => expect(requests.at(-1)?.get('paymentStatus')).toBe('failed'));

    await user.type(screen.getByLabelText(/customer email/i), 'alice@example.co.uk');
    await waitFor(() => expect(requests.at(-1)?.get('email')).toBe('alice@example.co.uk'));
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

  it('shows an empty state', async () => {
    respond = () => ({ items: [], nextCursor: null });
    renderOrders();
    expect(await screen.findByText(/no orders/i)).toBeTruthy();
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
    // 5xx is retried once (≈1 s) before the error shows.
    const alert = await screen.findByRole('alert', {}, { timeout: 3_000 });
    expect(alert.textContent).toMatch(/internal server error/i);
  });
});
