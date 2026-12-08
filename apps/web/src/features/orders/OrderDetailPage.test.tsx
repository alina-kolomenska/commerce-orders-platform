// @vitest-environment jsdom
import { type EmailNotification, type Order } from '@orders/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { order as baseOrder } from '../../test/fixtures.js';
import { OrderDetailPage } from './OrderDetailPage.js';

const ORDER_ID = baseOrder.id;
const inFiveMinutes = () => new Date(Date.now() + 5 * 60_000).toISOString();

const pendingOrder = (): Order => ({ ...baseOrder, expiresAt: inFiveMinutes() });

const notification: EmailNotification = {
  id: '0b6f6d1e-9a3c-4b2e-8d4f-0a1b2c3d4e5f',
  type: 'order_confirmation',
  status: 'pending',
  attemptCount: 0,
  lastError: null,
  sentAt: null,
  subject: 'Order confirmed: 6f1c2a4e',
  body: 'Hi Alice Turner,\nTotal paid (GBP): £263.97',
};

const paidOrder = (overrides: Partial<Order> = {}): Order => ({
  ...pendingOrder(),
  paymentStatus: 'paid',
  orderStatus: 'confirmed',
  paidAt: '2026-12-05T12:01:00.000Z',
  allowedActions: ['refund'],
  paymentAttempts: [
    {
      id: 'a1e1b1c1-0000-4000-8000-000000000001',
      outcome: 'succeeded',
      failureReason: null,
      createdAt: '2026-12-05T12:01:00.000Z',
    },
  ],
  notifications: [notification],
  ...overrides,
});

let current: Order;
let queryClient: QueryClient;
const payments: unknown[] = [];
let refunds = 0;

const server = setupServer(
  http.get(`*/api/orders/${ORDER_ID}`, () => HttpResponse.json(current)),
  http.post(`*/api/orders/${ORDER_ID}/payments`, async ({ request }) => {
    const body = (await request.json()) as { outcome: 'succeeded' | 'failed' };
    payments.push(body);
    const attempt = {
      id: `a1e1b1c1-0000-4000-8000-00000000000${payments.length}`,
      outcome: body.outcome,
      failureReason: body.outcome === 'failed' ? 'Simulated payment failure' : null,
      createdAt: '2026-12-05T12:01:00.000Z',
    };
    current =
      body.outcome === 'succeeded'
        ? paidOrder({ paymentAttempts: [...current.paymentAttempts, attempt] })
        : { ...current, paymentStatus: 'failed', paymentAttempts: [...current.paymentAttempts, attempt] };
    return HttpResponse.json({ attempt, order: current }, { status: 201 });
  }),
  http.post(`*/api/orders/${ORDER_ID}/refund`, () => {
    refunds += 1;
    current = {
      ...current,
      paymentStatus: 'refunded',
      orderStatus: 'refunded',
      refundedAt: '2026-12-05T12:02:00.000Z',
      allowedActions: [],
    };
    return HttpResponse.json(current);
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  payments.length = 0;
  refunds = 0;
});
afterAll(() => server.close());

function renderDetail(order: Order) {
  current = order;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  render(
    <QueryClientProvider client={queryClient}>
      <OrderDetailPage orderId={ORDER_ID} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const statusRegion = () => screen.getByRole('region', { name: /^status$/i });
const payButton = () => screen.queryByRole('button', { name: /simulate successful payment/i });
const failButton = () => screen.queryByRole('button', { name: /simulate failed payment/i });
const refundButton = () => screen.queryByRole('button', { name: /refund order/i });

describe('OrderDetailPage', () => {
  it('[R-MGT-2][R-PAY-3] a pending order shows lines, totals, a countdown and both payment actions', async () => {
    renderDetail(pendingOrder());

    await screen.findByRole('heading', { name: /order 6f1c2a4e/i });
    expect(screen.getByText('Ergonomic Office Chair')).toBeTruthy();
    expect(screen.getAllByText('£263.97').length).toBeGreaterThan(0);
    expect(
      within(statusRegion()).getByText(/^pending$/i, { selector: '[data-badge="payment"]' }),
    ).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toMatch(/^[45]:\d\d$/);
    // The window is configurable (ORDER_PAYMENT_TTL_MS), so the note must not name a fixed length.
    expect(within(statusRegion()).getByText(/expire automatically when the timer runs out/i)).toBeTruthy();
    expect(within(statusRegion()).queryByText(/10 minutes/i)).toBeNull();
    expect(payButton()).toBeTruthy();
    expect(failButton()).toBeTruthy();
    expect(refundButton()).toBeNull();
  });

  it('[R-PAY-1][R-EML-2] paying shows the paid state, the refund action and the pending email', async () => {
    const user = renderDetail(pendingOrder());
    await user.click(await screen.findByRole('button', { name: /simulate successful payment/i }));

    expect(payments).toEqual([{ outcome: 'succeeded' }]);
    expect(await screen.findByRole('button', { name: /refund order/i })).toBeTruthy();
    expect(within(statusRegion()).getByText(/^paid$/i, { selector: '[data-badge="payment"]' })).toBeTruthy();
    expect(payButton()).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    const email = screen.getByRole('region', { name: /confirmation email/i });
    expect(within(email).getByText(/^pending$/i)).toBeTruthy();
  });

  it('[R-PAY-2] a failed attempt appears in the history and the order stays payable', async () => {
    const user = renderDetail(pendingOrder());
    await user.click(await screen.findByRole('button', { name: /simulate failed payment/i }));

    const attempts = await screen.findByRole('region', { name: /payment attempts/i });
    expect(await within(attempts).findByText(/simulated payment failure/i)).toBeTruthy();
    expect(
      within(statusRegion()).getByText(/^failed$/i, { selector: '[data-badge="payment"]' }),
    ).toBeTruthy();
    expect(payButton()).toBeTruthy();
  });

  it('disables both payment actions while a payment is in flight', async () => {
    let release: () => void = () => undefined;
    server.use(
      http.post(`*/api/orders/${ORDER_ID}/payments`, async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json({ error: { code: 'ORDER_NOT_PAYABLE', message: 'x' } }, { status: 409 });
      }),
    );
    const user = renderDetail(pendingOrder());
    await user.click(await screen.findByRole('button', { name: /simulate successful payment/i }));

    await waitFor(() => expect(payButton()?.hasAttribute('disabled')).toBe(true));
    expect(failButton()?.hasAttribute('disabled')).toBe(true);
    release();
  });

  it('says which action is in progress while it is in flight', async () => {
    let release: () => void = () => undefined;
    server.use(
      http.post(`*/api/orders/${ORDER_ID}/refund`, async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(current);
      }),
    );
    const user = renderDetail(paidOrder());
    await user.click(await screen.findByRole('button', { name: /refund order/i }));

    expect((await within(statusRegion()).findByRole('status')).textContent).toMatch(/refunding/i);
    release();
  });

  it('keeps showing the order when a background refresh fails', async () => {
    renderDetail(paidOrder());
    await screen.findByRole('heading', { name: /order 6f1c2a4e/i });
    server.use(
      http.get(`*/api/orders/${ORDER_ID}`, () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500 }),
      ),
    );

    await queryClient.refetchQueries();
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not refresh/i);
    expect(screen.getByRole('heading', { name: /order 6f1c2a4e/i })).toBeTruthy();
    expect(refundButton()).toBeTruthy();
  });

  it('offers no retry when a refresh fails with an error retrying cannot fix (404)', async () => {
    renderDetail(paidOrder());
    await screen.findByRole('heading', { name: /order 6f1c2a4e/i });
    server.use(
      http.get(`*/api/orders/${ORDER_ID}`, () =>
        HttpResponse.json({ error: { code: 'ORDER_NOT_FOUND', message: 'x' } }, { status: 404 }),
      ),
    );

    await queryClient.refetchQueries();

    expect((await screen.findByRole('alert')).textContent).toMatch(/could not refresh/i);
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });

  it('offers to try again after the order fails to load', async () => {
    let failing = true;
    server.use(
      http.get(`*/api/orders/${ORDER_ID}`, () =>
        failing
          ? HttpResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500 })
          : HttpResponse.json(current),
      ),
    );
    const user = renderDetail(pendingOrder());
    await screen.findByRole('alert');

    failing = false;
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { name: /order 6f1c2a4e/i })).toBeTruthy();
  });

  it('[R-REF-1] a paid order offers only a refund, which shows the refunded state', async () => {
    const user = renderDetail(paidOrder());
    await user.click(await screen.findByRole('button', { name: /refund order/i }));

    expect(refunds).toBe(1);
    await waitFor(() =>
      expect(
        within(statusRegion()).getByText(/^refunded$/i, { selector: '[data-badge="payment"]' }),
      ).toBeTruthy(),
    );
    expect(refundButton()).toBeNull();
    expect(payButton()).toBeNull();
  });

  it('[R-REF-1] clears a stale payment error once a refund succeeds', async () => {
    server.use(
      http.post(`*/api/orders/${ORDER_ID}/payments`, () => {
        current = paidOrder(); // paid meanwhile in another tab
        return HttpResponse.json(
          { error: { code: 'ORDER_NOT_PAYABLE', message: 'This order cannot be paid in its current state' } },
          { status: 409 },
        );
      }),
    );
    const user = renderDetail(pendingOrder());
    await user.click(await screen.findByRole('button', { name: /simulate successful payment/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/can no longer be paid/i);

    await user.click(await screen.findByRole('button', { name: /refund order/i }));

    await waitFor(() =>
      expect(
        within(statusRegion()).getByText(/^refunded$/i, { selector: '[data-badge="payment"]' }),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[R-PAY-3] an expired order shows no actions and no countdown', async () => {
    renderDetail({
      ...baseOrder,
      paymentStatus: 'expired',
      orderStatus: 'cancelled',
      expiredAt: '2026-12-05T12:10:00.000Z',
      allowedActions: [],
    });

    await screen.findByRole('heading', { name: /order 6f1c2a4e/i });
    expect(
      within(statusRegion()).getByText(/^expired$/i, { selector: '[data-badge="payment"]' }),
    ).toBeTruthy();
    expect(
      within(statusRegion()).getByText(/^cancelled$/i, { selector: '[data-badge="order"]' }),
    ).toBeTruthy();
    expect(screen.getByText(/payment window closed/i)).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull();
    expect(payButton()).toBeNull();
    expect(refundButton()).toBeNull();
  });

  it('an overdue order the worker has not expired yet shows as expired, without actions', async () => {
    renderDetail({ ...baseOrder, expiresAt: new Date(Date.now() - 1_000).toISOString(), allowedActions: [] });

    await screen.findByRole('heading', { name: /order 6f1c2a4e/i });
    const status = statusRegion();
    expect(within(status).getByText(/^expired$/i, { selector: '[data-badge="payment"]' })).toBeTruthy();
    expect(within(status).getByText(/^cancelled$/i, { selector: '[data-badge="order"]' })).toBeTruthy();
    expect(within(status).getByText(/payment window closed/i)).toBeTruthy();
    expect(payButton()).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('item lines show the price excl. VAT; discount, VAT and total only in the totals', async () => {
    renderDetail(pendingOrder());
    const items = await screen.findByRole('region', { name: /^items$/i });
    const chair = within(items).getAllByRole('listitem')[0]!;
    expect(chair.textContent).toMatch(/£99\.98$/);
    expect(chair.textContent).not.toMatch(/£107\.98/);
  });

  it('lists payment attempts newest first in a collapsible block', async () => {
    const attempt = (n: number, outcome: 'succeeded' | 'failed', createdAt: string) => ({
      id: `a1e1b1c1-0000-4000-8000-00000000000${n}`,
      outcome,
      failureReason: outcome === 'failed' ? 'Simulated payment failure' : null,
      createdAt,
    });
    renderDetail(
      paidOrder({
        paymentAttempts: [
          attempt(1, 'failed', '2026-12-05T12:00:30.000Z'),
          attempt(2, 'succeeded', '2026-12-05T12:01:00.000Z'),
        ],
      }),
    );

    const region = await screen.findByRole('region', { name: /payment attempts/i });
    const items = within(region).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Succeeded/),
      expect.stringMatching(/^Failed/),
    ]);
    const details = region.querySelector('details');
    expect(details?.open).toBe(true);
    expect(within(details!.querySelector('summary')!).getByText(/2 attempts/i)).toBeTruthy();
  });

  it('[R-PAY-4] a late payment rejected with ORDER_EXPIRED explains it and reloads the expired order', async () => {
    server.use(
      http.post(`*/api/orders/${ORDER_ID}/payments`, () => {
        current = { ...current, paymentStatus: 'expired', orderStatus: 'cancelled', allowedActions: [] };
        return HttpResponse.json(
          { error: { code: 'ORDER_EXPIRED', message: 'The payment window for this order has closed' } },
          { status: 409 },
        );
      }),
    );
    const user = renderDetail(pendingOrder());
    await user.click(await screen.findByRole('button', { name: /simulate successful payment/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/expired/i);
    await waitFor(() => expect(payButton()).toBeNull());
    expect(
      within(statusRegion()).getByText(/^expired$/i, { selector: '[data-badge="payment"]' }),
    ).toBeTruthy();
  });

  it('[R-EML-5][R-EML-6] shows the email status, attempt count, last error and rendered body', async () => {
    renderDetail(
      paidOrder({
        notifications: [
          {
            ...notification,
            status: 'retrying',
            attemptCount: 2,
            lastError: 'Simulated transport failure (fail-first-n, attempt 2)',
          },
        ],
      }),
    );

    const email = await screen.findByRole('region', { name: /confirmation email/i });
    expect(within(email).getByText(/^retrying$/i)).toBeTruthy();
    expect(within(email).getByText(/2 attempts/i)).toBeTruthy();
    expect(within(email).getByText(/simulated transport failure/i)).toBeTruthy();
    expect(within(email).getByText(/^last error:/i)).toBeTruthy();
    expect(within(email).getByText(/Total paid \(GBP\): £263\.97/)).toBeTruthy();
  });

  it('a sent email says "delivered" once and shows an earlier failure as history, not as an error', async () => {
    renderDetail(
      paidOrder({
        notifications: [
          {
            ...notification,
            status: 'sent',
            attemptCount: 2,
            lastError: 'Simulated transport failure (fail-first-n, attempt 1)',
            sentAt: '2026-12-05T12:01:04.000Z',
          },
        ],
      }),
    );

    const email = await screen.findByRole('region', { name: /confirmation email/i });
    expect(within(email).getByText(/^sent$/i)).toBeTruthy();
    expect(email.textContent).toMatch(/2 attempts\s*·\s*delivered/);
    expect(email.textContent).not.toMatch(/·\s*sent/);
    expect(within(email).getByText(/^earlier attempt failed: simulated transport failure/i)).toBeTruthy();
    expect(within(email).queryByText(/last error/i)).toBeNull();
  });

  it('shows a not-found message for an unknown order', async () => {
    server.use(
      http.get(`*/api/orders/${ORDER_ID}`, () =>
        HttpResponse.json(
          { error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' } },
          { status: 404 },
        ),
      ),
    );
    renderDetail(pendingOrder());
    expect((await screen.findByRole('alert')).textContent).toMatch(/not found/i);
  });
});

describe('OrderDetailPage with a malformed id', () => {
  it('shows "not found" without calling the API', async () => {
    const requested: string[] = [];
    server.events.on('request:start', ({ request }) => void requested.push(request.url));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <OrderDetailPage orderId="abc" />
      </QueryClientProvider>,
    );

    expect((await screen.findByRole('alert')).textContent).toMatch(/order not found/i);
    expect(requested).toEqual([]);
    server.events.removeAllListeners();
  });
});
