// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { navigate } from './lib/router.js';
import { products } from './test/fixtures.js';

const server = setupServer(
  http.get('*/api/products', () => HttpResponse.json(products)),
  http.get('*/api/orders', () => HttpResponse.json({ items: [], nextCursor: null })),
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
afterAll(() => server.close());

describe('App', () => {
  it('navigates between pages when window.scrollTo returns a Promise (as in current browsers)', async () => {
    const scrollTo = vi
      .spyOn(window, 'scrollTo')
      .mockImplementation(() => Promise.resolve() as unknown as undefined);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App />
      </QueryClientProvider>,
    );
    await screen.findByRole('heading', { name: 'Checkout' });

    act(() => navigate('/orders'));

    expect(await screen.findByRole('heading', { name: 'Orders' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Orders' }).getAttribute('aria-current')).toBe('page');
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});
