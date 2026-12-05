import { CreateOrderRequest, type Currency } from '@orders/shared';
import { useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../lib/error-message.js';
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

  const request = useMemo(() => {
    const items = Object.entries(cart).map(([productId, quantity]) => ({ productId, quantity }));
    if (items.length === 0) return null;
    const parsed = CreateOrderRequest.safeParse({ email: debouncedEmail, items, couponCode: appliedCoupon });
    return parsed.success ? parsed.data : null;
  }, [cart, debouncedEmail, appliedCoupon]);

  const preview = useOrderPreview(request);
  // The request uses the debounced email: block submitting until it matches what the user sees.
  const emailSettled = email === debouncedEmail;
  const quote = request && !preview.isError ? preview.data : undefined;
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

  const canPlaceOrder = request !== null && emailSettled && quote !== undefined && !preview.isPlaceholderData;

  const placeOrder = () => {
    if (!request || !canPlaceOrder) return;
    const serialised = JSON.stringify(request);
    if (submission.current?.request !== serialised) {
      submission.current = { request: serialised, key: crypto.randomUUID() };
    }
    createOrder.mutate(
      { request, idempotencyKey: submission.current.key },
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
    <div className="min-h-dvh bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Checkout</h1>
            <p className="text-xs text-stone-500">Pick a customer, fill the cart and place an order.</p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-stone-500">Prices in</span>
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
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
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
              <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {errorMessage(products.error)}
              </p>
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

        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {createOrder.isSuccess && (
            <OrderConfirmation order={createOrder.data} onNewOrder={() => createOrder.reset()} />
          )}
          <CartPanel
            lines={cartLines}
            quote={quote}
            quoteLoading={preview.isFetching}
            previewError={request && preview.isError ? errorMessage(preview.error, productNames) : null}
            submitError={createOrder.isError ? errorMessage(createOrder.error, productNames) : null}
            appliedCoupon={appliedCoupon}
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
    </div>
  );
}
