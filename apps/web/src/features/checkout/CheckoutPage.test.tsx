// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
    previewBodies.push(await request.json());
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
  it('[R-CUR-2] shows catalogue prices excl. VAT and marks products not sold in the currency', async () => {
    renderCheckout();
    const chair = await screen.findByRole('article', { name: 'Ergonomic Office Chair' });
    expect(within(chair).getByText('£49.99')).toBeTruthy();
    expect(within(chair).getByText(/excl\. VAT/i)).toBeTruthy();
    const lock = screen.getByRole('article', { name: 'Bike Lock' });
    expect(within(lock).getByText(/not sold in GBP/i)).toBeTruthy();
    expect(within(lock).queryByRole('button', { name: /add to cart/i })).toBeNull();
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
