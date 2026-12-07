import { useEffect } from 'react';
import { CheckoutPage } from './features/checkout/CheckoutPage.js';
import { OrderDetailPage } from './features/orders/OrderDetailPage.js';
import { OrdersPage } from './features/orders/OrdersPage.js';
import { Link, matchRoute, type Route, usePathname } from './lib/router.js';

const NAV: { href: string; label: string; active: (route: Route) => boolean }[] = [
  { href: '/', label: 'Checkout', active: (r) => r.name === 'checkout' },
  { href: '/orders', label: 'Orders', active: (r) => r.name === 'orders' || r.name === 'order' },
];

export function App() {
  const pathname = usePathname();
  const route = matchRoute(pathname);

  // Block body: browsers may return a Promise from scrollTo, which React would treat as a cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="min-h-dvh bg-stone-50 text-stone-900">
      {/* Fixed height (h-12): PageHeader sticks right below it at top-12. */}
      <nav aria-label="Main" className="sticky top-0 z-40 h-12 bg-stone-900 text-stone-100">
        <div className="mx-auto flex h-full max-w-6xl items-center gap-1 px-4 sm:px-6">
          <span className="mr-3 text-sm font-semibold tracking-tight">Orders demo</span>
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active(route) ? 'page' : undefined}
              className="rounded-md px-3 py-1.5 text-sm text-stone-300 hover:text-white aria-[current=page]:bg-stone-700 aria-[current=page]:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {item.label}
            </Link>
          ))}
        </div>
      </nav>
      {route.name === 'checkout' ? (
        <CheckoutPage />
      ) : route.name === 'orders' ? (
        <OrdersPage />
      ) : route.name === 'order' ? (
        // key: a fresh page (and mutation state) per order.
        <OrderDetailPage key={route.id} orderId={route.id} />
      ) : (
        <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <p className="text-sm text-stone-600">
            Page not found.{' '}
            <Link href="/" className="underline">
              Go to Checkout
            </Link>
            .
          </p>
        </main>
      )}
    </div>
  );
}
