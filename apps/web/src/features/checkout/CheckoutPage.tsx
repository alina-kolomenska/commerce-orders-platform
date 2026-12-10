import { CreateOrderRequest, type Currency } from '@orders/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { QueryError } from '../../components/QueryError.js';
import { ApiError } from '../../lib/api.js';
import { demoCoupons } from '../../lib/demo-customers.js';
import { errorMessage } from '../../lib/error-message.js';
import { formatMinor } from '../../lib/format-minor.js';
import { useCreateOrder, useOrderPreview, useProducts } from '../../lib/queries.js';
import { useDebouncedValue } from '../../lib/use-debounced-value.js';
import { CartPanel, type CartLine } from './CartPanel.js';
import { CustomerPicker } from './CustomerPicker.js';
import { OrderConfirmation } from './OrderConfirmation.js';
import { ProductCard } from './ProductCard.js';

const CURRENCIES: Currency[] = ['GBP', 'EUR'];

export function CheckoutPage() {
  const [email, setEmail] = useState('');
  const [selectedCurrency, setSelectedCurrency] = useState<Currency>('GBP');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [appliedCoupon, setAppliedCoupon] = useState<string | undefined>();
  const debouncedEmail = useDebouncedValue(email, 250);
  // R-IDM-1: one key per submitted request, reused on retry so a lost response cannot create a second order.
  const submission = useRef<{ request: string; key: string } | null>(null);
  // Below lg the cart is a slide-in panel opened from the bottom bar; from lg up it is the sticky sidebar,
  // pinned below the sticky nav (3rem) and page header (4.75rem) plus a 1.5rem gap.
  const [cartOpen, setCartOpen] = useState(false);
  const cartToggle = useRef<HTMLButtonElement>(null);
  const cartClose = useRef<HTMLButtonElement>(null);
  const cartPanel = useRef<HTMLElement>(null);
  const returnFocus = useRef(false);
  const closeCart = useCallback(() => {
    returnFocus.current = true;
    setCartOpen(false);
  }, []);

  useEffect(() => {
    if (!cartOpen) {
      // After the re-render that removes `inert`; focusing an inert element would do nothing.
      if (returnFocus.current) cartToggle.current?.focus();
      returnFocus.current = false;
      return;
    }
    cartClose.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeCart();
      if (event.key === 'Tab') trapFocus(event, cartPanel.current);
    };
    document.addEventListener('keydown', onKeyDown);
    // The panel only exists below lg; growing past it turns the panel back into the sidebar.
    const desktop = window.matchMedia?.('(min-width: 64rem)');
    const onDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setCartOpen(false);
    };
    desktop?.addEventListener('change', onDesktop);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      desktop?.removeEventListener('change', onDesktop);
    };
  }, [cartOpen, closeCart]);

  const request = useMemo(() => {
    const items = Object.entries(cart).map(([productId, quantity]) => ({ productId, quantity }));
    if (items.length === 0) return null;
    const parsed = CreateOrderRequest.safeParse({ email: debouncedEmail, items, couponCode: appliedCoupon });
    return parsed.success ? parsed.data : null;
  }, [cart, debouncedEmail, appliedCoupon]);

  const preview = useOrderPreview(request);
  // A rejected coupon (any COUPON_* error) is shown as "not applied" and the order is quoted and placed
  // without it; the coupon query keeps running, so it applies again once the cart makes it eligible.
  const couponError =
    request?.couponCode !== undefined &&
    preview.error instanceof ApiError &&
    preview.error.code.startsWith('COUPON_')
      ? errorMessage(preview.error)
      : null;
  // The last settled verdict on the coupon, kept while a changed cart is re-quoted so the note and the
  // coupon-less totals don't flash. Updated during render (React's "adjust state on change" pattern).
  const [rejection, setRejection] = useState<{ code: string; message: string } | null>(null);
  if (!preview.isFetching) {
    const settled =
      couponError && request?.couponCode ? { code: request.couponCode, message: couponError } : null;
    if (settled?.code !== rejection?.code || settled?.message !== rejection?.message) setRejection(settled);
  }
  const stillRejected = preview.isFetching && rejection !== null && rejection.code === request?.couponCode;
  const couponMessage = couponError ?? (stillRejected ? rejection.message : null);
  const couponRejected = couponMessage !== null;
  const requestWithoutCoupon = useMemo(() => {
    if (!couponRejected || !request) return null;
    const { couponCode: _rejected, ...rest } = request;
    return rest;
  }, [couponRejected, request]);
  const fallbackPreview = useOrderPreview(requestWithoutCoupon);
  const activeRequest = couponRejected ? requestWithoutCoupon : request;
  const activePreview = couponRejected ? fallbackPreview : preview;
  // The request uses the debounced email: block submitting until it matches what the user sees.
  const emailSettled = email === debouncedEmail;
  const quote = activeRequest && !activePreview.isError ? activePreview.data : undefined;
  // The customer profile decides the currency (R-CUS-3); the toggle only applies before a quote exists.
  const currency = quote?.currency ?? selectedCurrency;
  const products = useProducts(currency);
  const createOrder = useCreateOrder();

  const productNames = useMemo(
    () => new Map((products.data ?? []).map((p) => [p.id, p.name])),
    [products.data],
  );
  const cartLines: CartLine[] = Object.entries(cart).map(([productId, quantity]) => ({
    productId,
    quantity,
    product: products.data?.find((p) => p.id === productId),
  }));

  const setQuantity = (productId: string, quantity: number) => {
    createOrder.reset();
    setCart(({ [productId]: _removed, ...rest }) =>
      quantity > 0 ? { ...rest, [productId]: quantity } : rest,
    );
  };

  const itemCount = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
  const cartSummary = [
    'View cart',
    `${itemCount} ${itemCount === 1 ? 'item' : 'items'}`,
    ...(quote ? [formatMinor(quote.totalMinor, quote.currency)] : []),
  ].join(' · ');

  // While a rejected coupon is re-checked (cart change or refetch), wait for its verdict: it may apply now.
  const canPlaceOrder =
    activeRequest !== null &&
    emailSettled &&
    quote !== undefined &&
    !activePreview.isPlaceholderData &&
    !(couponRejected && preview.isFetching);

  const placeOrder = () => {
    if (!activeRequest || !canPlaceOrder) return;
    const serialised = JSON.stringify(activeRequest);
    if (submission.current?.request !== serialised) {
      submission.current = { request: serialised, key: crypto.randomUUID() };
    }
    createOrder.mutate(
      { request: activeRequest, idempotencyKey: submission.current.key },
      {
        onSuccess: () => {
          submission.current = null;
          setCart({});
          setAppliedCoupon(undefined);
        },
      },
    );
  };

  return (
    <div>
      <PageHeader
        inert={cartOpen}
        title="Checkout"
        description="Pick a customer and place an order."
        actions={
          <>
            {/* Hidden on phones so this header is as tall as on the other pages; the group keeps its "Currency" label. */}
            <span className="hidden whitespace-nowrap text-stone-500 sm:inline">Prices in</span>
            <div className="flex rounded-lg border border-stone-300 p-0.5" role="group" aria-label="Currency">
              {CURRENCIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={currency === c}
                  disabled={quote !== undefined}
                  title={quote ? "Set by the customer's profile" : undefined}
                  onClick={() => setSelectedCurrency(c)}
                  className={`rounded-md px-2.5 py-1 font-medium focus-visible:outline-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed ${
                    currency === c ? 'bg-stone-900 text-white' : 'text-stone-600'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </>
        }
      />

      <main className="mx-auto grid max-w-6xl gap-6 px-4 pt-6 pb-24 sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:pb-6">
        <div inert={cartOpen} className="space-y-6">
          <CustomerPicker
            email={email}
            onEmailChange={setEmail}
            onPick={(pickedEmail, pickedCurrency) => {
              setEmail(pickedEmail);
              setSelectedCurrency(pickedCurrency);
            }}
          />

          <section aria-labelledby="catalogue-heading">
            <h2 id="catalogue-heading" className="mb-3 text-sm font-semibold text-stone-900">
              Products
            </h2>
            {products.isPending ? (
              <p className="text-sm text-stone-500">Loading products…</p>
            ) : products.isError ? (
              <QueryError message={errorMessage(products.error)} onRetry={() => void products.refetch()} />
            ) : products.data.length === 0 ? (
              <p className="text-sm text-stone-500">No products yet. Run `pnpm db:seed`.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {products.data.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    currency={currency}
                    quantity={cart[product.id] ?? 0}
                    onQuantityChange={(q) => setQuantity(product.id, q)}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        {cartOpen && (
          <div
            aria-hidden="true"
            onClick={closeCart}
            className="fixed inset-0 z-40 bg-stone-900/40 lg:hidden"
          />
        )}
        <aside
          ref={cartPanel}
          aria-label="Cart"
          data-state={cartOpen ? 'open' : 'closed'}
          className={`fixed inset-y-0 right-0 z-50 w-full max-w-sm space-y-4 overflow-y-auto overscroll-contain bg-stone-50 p-4 shadow-2xl transition-[transform,visibility] duration-200 ease-out motion-reduce:transition-none lg:visible lg:sticky lg:top-[9.25rem] lg:right-auto lg:bottom-auto lg:z-auto lg:w-auto lg:max-w-none lg:translate-x-0 lg:self-start lg:overflow-visible lg:bg-transparent lg:p-0 lg:shadow-none ${
            cartOpen ? 'visible translate-x-0' : 'invisible translate-x-full'
          }`}
        >
          <div className="flex items-center justify-between lg:hidden">
            <p className="text-sm font-semibold text-stone-900">Your cart</p>
            <button
              ref={cartClose}
              type="button"
              onClick={closeCart}
              aria-label="Close cart"
              className="rounded-md px-2 py-1 text-lg leading-none text-stone-600 hover:bg-stone-200 focus-visible:outline-2 focus-visible:outline-stone-900"
            >
              ×
            </button>
          </div>
          {createOrder.isSuccess && (
            <OrderConfirmation order={createOrder.data} onNewOrder={() => createOrder.reset()} />
          )}
          <CartPanel
            lines={cartLines}
            quote={quote}
            quoteLoading={activePreview.isFetching}
            previewError={
              activeRequest && activePreview.isError ? errorMessage(activePreview.error, productNames) : null
            }
            couponError={couponMessage}
            submitError={createOrder.isError ? errorMessage(createOrder.error, productNames) : null}
            appliedCoupon={appliedCoupon}
            couponShortcuts={demoCoupons(email)}
            canPlaceOrder={canPlaceOrder}
            placing={createOrder.isPending}
            onQuantityChange={setQuantity}
            onApplyCoupon={(code) => {
              createOrder.reset();
              setAppliedCoupon(code);
            }}
            onPlaceOrder={placeOrder}
          />
        </aside>
      </main>

      {(itemCount > 0 || createOrder.isSuccess) && (
        <div
          inert={cartOpen}
          className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 p-3 backdrop-blur lg:hidden"
        >
          <button
            ref={cartToggle}
            type="button"
            aria-expanded={cartOpen}
            onClick={() => setCartOpen(true)}
            className="w-full rounded-lg bg-stone-900 px-3 py-2.5 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            {cartSummary}
          </button>
        </div>
      )}
    </div>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';

/** Keeps Tab and Shift+Tab cycling inside the open cart panel. */
function trapFocus(event: KeyboardEvent, panel: HTMLElement | null): void {
  if (!panel) return;
  const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
  const first = focusable[0];
  const last = focusable.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !panel.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}
