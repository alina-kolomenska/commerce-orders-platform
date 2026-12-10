// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { order, products, quote } from '../../test/fixtures.js';
import { CheckoutPage } from './CheckoutPage.js';

const previewBodies: unknown[] = [];
const createRequests: { key: string | null; body: unknown }[] = [];

const server = setupServer(
  http.get('*/api/products', () => HttpResponse.json(products)),
  http.post('*/api/orders/preview', async ({ request }) => {
    // Reserve the slot before awaiting the body, so previewBodies keeps request order under load.
    const slot = previewBodies.push(undefined) - 1;
    previewBodies[slot] = await request.json();
    return HttpResponse.json(quote);
  }),
  http.post('*/api/orders', async ({ request }) => {
    createRequests.push({ key: request.headers.get('idempotency-key'), body: await request.json() });
    return HttpResponse.json(order, { status: 201 });
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  previewBodies.length = 0;
  createRequests.length = 0;
});
afterAll(() => server.close());

function renderCheckout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CheckoutPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

async function fillCart(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /alice/i }));
  const chair = await screen.findByRole('article', { name: 'Ergonomic Office Chair' });
  await user.click(within(chair).getByRole('button', { name: /add to cart/i }));
  await user.click(within(chair).getByRole('button', { name: /increase quantity/i }));
  const headphones = screen.getByRole('article', { name: 'Wireless Headphones' });
  await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
  await user.type(screen.getByLabelText(/coupon code/i), 'furn10');
  await user.click(screen.getByRole('button', { name: /apply/i }));
}

/** Waits until the latest preview has arrived and "Place order" is enabled. */
async function waitForQuote() {
  await screen.findByText('£263.97');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /place order/i }).hasAttribute('disabled')).toBe(false),
  );
}

describe('CheckoutPage', () => {
  it('offers to try again when the catalogue fails to load', async () => {
    let failing = true;
    server.use(
      http.get('*/api/products', () =>
        failing
          ? HttpResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500 })
          : HttpResponse.json(products),
      ),
    );
    const user = renderCheckout();
    await screen.findByRole('alert');

    failing = false;
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('article', { name: 'Ergonomic Office Chair' })).toBeTruthy();
  });

  it('[R-CUR-2] shows catalogue prices excl. VAT and marks products not sold in the currency', async () => {
    renderCheckout();
    const chair = await screen.findByRole('article', { name: 'Ergonomic Office Chair' });
    expect(within(chair).getByText('£49.99')).toBeTruthy();
    expect(within(chair).getByText(/excl\. VAT/i)).toBeTruthy();
    const lock = screen.getByRole('article', { name: 'Bike Lock' });
    expect(within(lock).getByText(/not sold in GBP/i)).toBeTruthy();
    expect(within(lock).queryByRole('button', { name: /add to cart/i })).toBeNull();
  });

  it("offers the demo customer's seeded coupons as pills that only fill in the code; Apply applies it", async () => {
    const user = renderCheckout();
    await user.click(screen.getByRole('button', { name: /ben clarke/i }));
    const chair = await screen.findByRole('article', { name: 'Ergonomic Office Chair' });
    await user.click(within(chair).getByRole('button', { name: /add to cart/i }));
    expect(screen.queryByRole('group', { name: /saved coupons/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: /alice/i }));
    await user.click(within(chair).getByRole('button', { name: /increase quantity/i }));
    const headphones = screen.getByRole('article', { name: 'Wireless Headphones' });
    await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
    const pills = screen.getByRole('group', { name: /saved coupons/i });
    expect(within(pills).getByRole('button', { name: 'SUMMER15 (expired)' })).toBeTruthy();
    await user.click(within(pills).getByRole('button', { name: 'FURN10' }));

    expect(screen.getByLabelText<HTMLInputElement>(/coupon code/i).value).toBe('FURN10');
    await waitForQuote();
    expect(previewBodies.some((b) => (b as { couponCode?: string }).couponCode !== undefined)).toBe(false);
    expect(screen.queryByText(/applied:/i)).toBeNull();

    await user.click(screen.getByRole('button', { name: /^apply$/i }));
    await waitFor(() =>
      expect(previewBodies.at(-1)).toMatchObject({ email: 'alice@example.co.uk', couponCode: 'FURN10' }),
    );
  });

  it('[R-PRC-5] shows the totals returned by the server preview, sending no prices', async () => {
    const user = renderCheckout();
    await fillCart(user);

    const summary = await screen.findByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText('£263.97')).toBeTruthy();
    expect(within(summary).getByText('£229.97')).toBeTruthy();
    expect(within(summary).getByText('−£10.00')).toBeTruthy();
    expect(within(summary).getByText(/VAT 20%/)).toBeTruthy();
    expect(within(summary).getByText('£44.00')).toBeTruthy();
    // ORDER_PAYMENT_TTL_MS is configurable, so the reservation note must not name a fixed length.
    expect(within(summary).getByText(/reserved until the payment window closes/i)).toBeTruthy();
    expect(previewBodies.at(-1)).toEqual({
      email: 'alice@example.co.uk',
      items: [
        { productId: 'prod_chair', quantity: 2 },
        { productId: 'prod_headphones', quantity: 1 },
      ],
      couponCode: 'FURN10',
    });
  });

  it('[R-IDM-1] places the order with a fresh UUID Idempotency-Key and shows the created order', async () => {
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();

    await user.click(screen.getByRole('button', { name: /place order/i }));

    const confirmation = await screen.findByRole('region', { name: /order placed/i });
    expect(within(confirmation).getByText(order.id)).toBeTruthy();
    expect(within(confirmation).getByText('£263.97')).toBeTruthy();
    expect(createRequests).toHaveLength(1);
    expect(createRequests[0]?.key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(createRequests[0]?.body).toEqual(previewBodies.at(-1));
  });

  it('[R-PAY-1] links the placed order to its detail page, where it can be paid', async () => {
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();
    await user.click(screen.getByRole('button', { name: /place order/i }));

    const confirmation = await screen.findByRole('region', { name: /order placed/i });
    const link = within(confirmation).getByRole('link', { name: /pay or view order/i });
    expect(link.getAttribute('href')).toBe(`/orders/${order.id}`);
  });

  it('[R-IDM-1] retries a failed submission with the same Idempotency-Key, and uses a new key after the cart changes', async () => {
    server.use(
      http.post('*/api/orders', async ({ request }) => {
        createRequests.push({ key: request.headers.get('idempotency-key'), body: await request.json() });
        return HttpResponse.error(); // e.g. the order committed but the response was lost
      }),
    );
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();

    await user.click(screen.getByRole('button', { name: /place order/i }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: /place order/i }));
    await waitFor(() => expect(createRequests).toHaveLength(2));
    expect(createRequests[1]?.key).toBe(createRequests[0]?.key);

    const chair = screen.getByRole('article', { name: 'Ergonomic Office Chair' });
    await user.click(within(chair).getByRole('button', { name: /increase quantity/i }));
    await waitForQuote();
    await user.click(screen.getByRole('button', { name: /place order/i }));
    await waitFor(() => expect(createRequests).toHaveLength(3));
    expect(createRequests[2]?.key).not.toBe(createRequests[0]?.key);
  });

  it('[R-CUS-1] never places the order for the previous customer while a changed email is still debouncing', async () => {
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();

    await user.click(screen.getByRole('button', { name: /ben/i }));
    // Within the 250 ms debounce the last quote is still Alice's; the order must not go to her.
    await user.click(screen.getByRole('button', { name: /place order/i }));
    await waitForQuote();
    await waitFor(() => expect(previewBodies.at(-1)).toMatchObject({ email: 'ben@example.co.uk' }));
    await user.click(screen.getByRole('button', { name: /place order/i }));

    await screen.findByRole('region', { name: /order placed/i });
    expect(createRequests.map((r) => (r.body as { email: string }).email)).toEqual(['ben@example.co.uk']);
  });

  it('[R-STK-1] explains an INSUFFICIENT_STOCK error and names the product', async () => {
    server.use(
      http.post('*/api/orders', () =>
        HttpResponse.json(
          {
            error: {
              code: 'INSUFFICIENT_STOCK',
              message: 'Not enough stock for a product',
              details: { productId: 'prod_headphones', requested: 1, available: 0 },
            },
          },
          { status: 409 },
        ),
      ),
    );
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();
    await user.click(screen.getByRole('button', { name: /place order/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/Wireless Headphones.*only 0 left/i);
  });

  it('cart lines show the price excl. VAT; discount, VAT and total only in the summary', async () => {
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();

    const lines = within(screen.getByRole('region', { name: /order summary/i })).getAllByRole('listitem');
    // Chair 2 × £49.99 and headphones 1 × £129.99 (server subtotals), not the VAT-inclusive line totals.
    expect(lines[0]!.textContent).toMatch(/£99\.98/);
    expect(lines[0]!.textContent).toMatch(/£49\.99 each/);
    expect(lines[0]!.textContent).not.toMatch(/£107\.98/);
    expect(lines[1]!.textContent).toMatch(/£129\.99/);
    expect(lines[1]!.textContent).not.toMatch(/each|£155\.99/);
  });

  it('[R-CPN-5][R-CPN-3] a rejected coupon is marked not applied, and the full price can still be ordered', async () => {
    const withoutCoupon = {
      ...quote,
      coupon: null,
      discountMinor: 0,
      netMinor: 22997,
      vatMinor: 4600,
      totalMinor: 27597,
    };
    server.use(
      http.post('*/api/orders/preview', async ({ request }) => {
        const body = (await request.json()) as { couponCode?: string };
        previewBodies.push(body);
        return body.couponCode
          ? HttpResponse.json(
              {
                error: {
                  code: 'COUPON_NOT_APPLICABLE',
                  message: 'Coupon does not apply',
                  details: { category: 'furniture' },
                },
              },
              { status: 422 },
            )
          : HttpResponse.json(withoutCoupon);
      }),
    );
    const user = renderCheckout();
    await fillCart(user);

    const summary = screen.getByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText('£275.97')).toBeTruthy();
    const couponNote = within(summary)
      .getByText(/not applied/i)
      .closest('p')!;
    expect(couponNote.textContent).toMatch(/FURN10 not applied: .*only applies to furniture/i);
    expect(within(summary).queryByRole('alert')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /place order/i }).hasAttribute('disabled')).toBe(false),
    );

    await user.click(screen.getByRole('button', { name: /place order/i }));
    await waitFor(() => expect(createRequests).toHaveLength(1));
    expect(createRequests[0]!.body).not.toHaveProperty('couponCode');
  });

  it('keeps a rejected coupon marked "not applied" while the preview for a changed cart is loading', async () => {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let heldRequests = 0;
    server.use(
      http.post('*/api/orders/preview', async ({ request }) => {
        const body = (await request.json()) as { couponCode?: string };
        if (!body.couponCode) return HttpResponse.json(quote);
        if (hold) {
          heldRequests += 1;
          await hold;
        }
        return HttpResponse.json(
          {
            error: {
              code: 'COUPON_NOT_APPLICABLE',
              message: 'Coupon does not apply',
              details: { category: 'furniture' },
            },
          },
          { status: 422 },
        );
      }),
    );
    const user = renderCheckout();
    await user.click(screen.getByRole('button', { name: /alice/i }));
    const headphones = await screen.findByRole('article', { name: 'Wireless Headphones' });
    await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
    await user.type(screen.getByLabelText(/coupon code/i), 'furn10');
    await user.click(screen.getByRole('button', { name: /apply/i }));
    const summary = screen.getByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText(/not applied/i)).toBeTruthy();

    hold = new Promise<void>((resolve) => (release = resolve));
    await user.click(within(headphones).getByRole('button', { name: /increase quantity/i }));
    await waitFor(() => expect(heldRequests).toBe(1));

    expect(within(summary).getByText(/not applied/i)).toBeTruthy();
    expect(within(summary).queryByText(/^Applied:/)).toBeNull();
    expect(within(summary).queryByText(/calculating/i)).toBeNull();
    release();
  });

  it('[R-CPN-5] a rejected category coupon applies again once an eligible product is added', async () => {
    server.use(
      http.post('*/api/orders/preview', async ({ request }) => {
        const body = (await request.json()) as { couponCode?: string; items: { productId: string }[] };
        const hasFurniture = body.items.some((i) => i.productId === 'prod_chair');
        if (body.couponCode && !hasFurniture)
          return HttpResponse.json(
            {
              error: {
                code: 'COUPON_NOT_APPLICABLE',
                message: 'Coupon does not apply',
                details: { category: 'furniture' },
              },
            },
            { status: 422 },
          );
        return HttpResponse.json(quote);
      }),
    );
    const user = renderCheckout();
    await user.click(screen.getByRole('button', { name: /alice/i }));
    const headphones = await screen.findByRole('article', { name: 'Wireless Headphones' });
    await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
    await user.type(screen.getByLabelText(/coupon code/i), 'furn10');
    await user.click(screen.getByRole('button', { name: /apply/i }));
    const summary = screen.getByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText(/not applied/i)).toBeTruthy();

    const chair = screen.getByRole('article', { name: 'Ergonomic Office Chair' });
    await user.click(within(chair).getByRole('button', { name: /add to cart/i }));

    await waitFor(() => expect(within(summary).queryByText(/not applied/i)).toBeNull());
    expect(within(summary).getByText(/^Applied:/)).toBeTruthy();
    expect(await within(summary).findByText('£263.97')).toBeTruthy();
  });

  it('[R-CPN-5] keeps "Place order" disabled until the coupon is re-checked for a changed cart', async () => {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let heldRequests = 0;
    server.use(
      http.post('*/api/orders/preview', async ({ request }) => {
        const body = (await request.json()) as { couponCode?: string; items: { productId: string }[] };
        const hasFurniture = body.items.some((i) => i.productId === 'prod_chair');
        if (body.couponCode && !hasFurniture)
          return HttpResponse.json(
            {
              error: {
                code: 'COUPON_NOT_APPLICABLE',
                message: 'Coupon does not apply',
                details: { category: 'furniture' },
              },
            },
            { status: 422 },
          );
        if (body.couponCode && hold) {
          heldRequests += 1;
          await hold;
        }
        // A distinct coupon-less total for the new cart, so the test can tell when that fallback has arrived.
        if (!body.couponCode && hasFurniture)
          return HttpResponse.json({ ...quote, coupon: null, discountMinor: 0, totalMinor: 27597 });
        return HttpResponse.json(quote);
      }),
    );
    const user = renderCheckout();
    await user.click(screen.getByRole('button', { name: /alice/i }));
    const headphones = await screen.findByRole('article', { name: 'Wireless Headphones' });
    await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
    await user.type(screen.getByLabelText(/coupon code/i), 'furn10');
    await user.click(screen.getByRole('button', { name: /apply/i }));
    const summary = screen.getByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText(/not applied/i)).toBeTruthy();

    hold = new Promise<void>((resolve) => (release = resolve));
    const chair = screen.getByRole('article', { name: 'Ergonomic Office Chair' });
    await user.click(within(chair).getByRole('button', { name: /add to cart/i }));
    await waitFor(() => expect(heldRequests).toBe(1));
    // The coupon-less fallback for the new cart has arrived; the coupon check is still held.
    expect(await within(summary).findByText('£275.97')).toBeTruthy();

    const placeOrder = screen.getByRole('button', { name: /place order/i });
    expect(placeOrder.hasAttribute('disabled')).toBe(true);

    release();
    await waitFor(() => expect(within(summary).getByText(/^Applied:/)).toBeTruthy());
    await waitFor(() => expect(placeOrder.hasAttribute('disabled')).toBe(false));
  });

  it('[R-CPN-5] enables "Place order" again with the new full-price total when the re-checked coupon is still rejected', async () => {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let heldRequests = 0;
    server.use(
      http.post('*/api/orders/preview', async ({ request }) => {
        const body = (await request.json()) as { couponCode?: string; items: { quantity: number }[] };
        if (body.couponCode) {
          if (hold) {
            heldRequests += 1;
            await hold;
          }
          return HttpResponse.json(
            {
              error: {
                code: 'COUPON_NOT_APPLICABLE',
                message: 'Coupon does not apply',
                details: { category: 'furniture' },
              },
            },
            { status: 422 },
          );
        }
        const quantity = body.items.reduce((sum, i) => sum + i.quantity, 0);
        return HttpResponse.json({ ...quote, coupon: null, discountMinor: 0, totalMinor: 10798 * quantity });
      }),
    );
    const user = renderCheckout();
    await user.click(screen.getByRole('button', { name: /alice/i }));
    const headphones = await screen.findByRole('article', { name: 'Wireless Headphones' });
    await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
    await user.type(screen.getByLabelText(/coupon code/i), 'furn10');
    await user.click(screen.getByRole('button', { name: /apply/i }));
    const summary = screen.getByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText('£107.98')).toBeTruthy();

    hold = new Promise<void>((resolve) => (release = resolve));
    await user.click(within(headphones).getByRole('button', { name: /increase quantity/i }));
    await waitFor(() => expect(heldRequests).toBe(1));
    expect(await within(summary).findByText('£215.96')).toBeTruthy();
    const placeOrder = screen.getByRole('button', { name: /place order/i });
    expect(placeOrder.hasAttribute('disabled')).toBe(true);

    release();
    await waitFor(() => expect(placeOrder.hasAttribute('disabled')).toBe(false));
    expect(within(summary).getByText(/not applied/i)).toBeTruthy();
    expect(within(summary).getByText('£215.96')).toBeTruthy();

    await user.click(placeOrder);
    await waitFor(() => expect(createRequests).toHaveLength(1));
    expect(createRequests[0]!.body).not.toHaveProperty('couponCode');
    expect(createRequests[0]!.body).toMatchObject({ items: [{ quantity: 2 }] });
  });

  it('[R-CPN-5] also waits for the coupon verdict when returning to the tab re-checks a rejected coupon', async () => {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let heldRequests = 0;
    server.use(
      http.post('*/api/orders/preview', async ({ request }) => {
        const body = (await request.json()) as { couponCode?: string };
        if (!body.couponCode) return HttpResponse.json({ ...quote, coupon: null, discountMinor: 0 });
        if (hold) {
          heldRequests += 1;
          await hold;
        }
        return HttpResponse.json(
          {
            error: {
              code: 'COUPON_NOT_APPLICABLE',
              message: 'Coupon does not apply',
              details: { category: 'furniture' },
            },
          },
          { status: 422 },
        );
      }),
    );
    const user = renderCheckout();
    await user.click(screen.getByRole('button', { name: /alice/i }));
    const headphones = await screen.findByRole('article', { name: 'Wireless Headphones' });
    await user.click(within(headphones).getByRole('button', { name: /add to cart/i }));
    await user.type(screen.getByLabelText(/coupon code/i), 'furn10');
    await user.click(screen.getByRole('button', { name: /apply/i }));
    const summary = screen.getByRole('region', { name: /order summary/i });
    expect(await within(summary).findByText(/not applied/i)).toBeTruthy();
    const placeOrder = screen.getByRole('button', { name: /place order/i });
    await waitFor(() => expect(placeOrder.hasAttribute('disabled')).toBe(false));

    hold = new Promise<void>((resolve) => (release = resolve));
    try {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await waitFor(() => expect(heldRequests).toBe(1));
      expect(placeOrder.hasAttribute('disabled')).toBe(true);

      release();
      await waitFor(() => expect(placeOrder.hasAttribute('disabled')).toBe(false));
      expect(within(summary).getByText(/not applied/i)).toBeTruthy();
    } finally {
      release();
      focusManager.setFocused(undefined);
    }
  });

  it('[R-CUS-2] shows the preview error when the email is not a known customer', async () => {
    server.use(
      http.post('*/api/orders/preview', () =>
        HttpResponse.json(
          { error: { code: 'CUSTOMER_NOT_FOUND', message: 'No customer with this email' } },
          { status: 422 },
        ),
      ),
    );
    const user = renderCheckout();
    await user.type(screen.getByLabelText(/email/i), 'nobody@example.com');
    const chair = await screen.findByRole('article', { name: 'Ergonomic Office Chair' });
    await user.click(within(chair).getByRole('button', { name: /add to cart/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/no customer/i);
    expect(screen.getByRole('button', { name: /place order/i }).hasAttribute('disabled')).toBe(true);
  });
});

describe('CheckoutPage cart panel on small screens', () => {
  it('opens the cart as a side panel from the cart bar, and closes it with Escape or the close button', async () => {
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();

    const toggle = screen.getByRole('button', { name: /view cart/i });
    expect(toggle.textContent).toMatch(/3 items · £263\.97/);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const panel = screen.getByRole('complementary', { name: /cart/i });
    expect(panel.dataset.state).toBe('closed');

    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.dataset.state).toBe('open');
    const close = within(panel).getByRole('button', { name: /close cart/i });
    expect(document.activeElement).toBe(close);

    await user.keyboard('{Escape}');
    expect(panel.dataset.state).toBe('closed');
    expect(document.activeElement).toBe(toggle);

    await user.click(toggle);
    await user.click(within(panel).getByRole('button', { name: /close cart/i }));
    expect(panel.dataset.state).toBe('closed');
  });
});

describe('CheckoutPage cart panel accessibility', () => {
  it('makes the page behind the open panel inert and keeps Tab focus inside the panel', async () => {
    const user = renderCheckout();
    await fillCart(user);
    await waitForQuote();
    const catalogue = screen.getByRole('region', { name: /products/i });
    expect(catalogue.closest('[inert]')).toBeNull();

    await user.click(screen.getByRole('button', { name: /view cart/i }));
    const panel = screen.getByRole('complementary', { name: /cart/i });
    expect(catalogue.closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Checkout' }).closest('[inert]')).not.toBeNull();
    expect(panel.closest('[inert]')).toBeNull();

    const close = within(panel).getByRole('button', { name: /close cart/i });
    expect(document.activeElement).toBe(close);
    await user.tab({ shift: true });
    const last = document.activeElement;
    expect(panel.contains(last)).toBe(true);
    expect(last).not.toBe(close);
    await user.tab();
    expect(document.activeElement).toBe(close);

    await user.keyboard('{Escape}');
    expect(catalogue.closest('[inert]')).toBeNull();
  });
});
