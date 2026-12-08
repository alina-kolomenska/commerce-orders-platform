import { type OrderQuote, type Product } from '@orders/shared';
import { useState } from 'react';
import { type DemoCoupon } from '../../lib/demo-customers.js';
import { formatMinor } from '../../lib/format-minor.js';
import { maxQuantity, QuantityStepper } from './ProductCard.js';
import { Totals } from './Totals.js';

export interface CartLine {
  product: Product | undefined;
  productId: string;
  quantity: number;
}

interface Props {
  lines: CartLine[];
  quote: OrderQuote | undefined;
  quoteLoading: boolean;
  previewError: string | null;
  /** Why the applied coupon was rejected; the quote shown is then without it. */
  couponError: string | null;
  submitError: string | null;
  appliedCoupon: string | undefined;
  /** Seeded coupons of a demo customer; a pill only fills the field, Apply applies it. Empty for other emails. */
  couponShortcuts: readonly DemoCoupon[];
  canPlaceOrder: boolean;
  placing: boolean;
  onQuantityChange: (productId: string, quantity: number) => void;
  onApplyCoupon: (code: string | undefined) => void;
  onPlaceOrder: () => void;
}

export function CartPanel(props: Props) {
  const { lines, quote, appliedCoupon } = props;
  const [couponInput, setCouponInput] = useState('');
  const quoteLine = (productId: string) => quote?.lines.find((l) => l.productId === productId);

  return (
    <section
      aria-labelledby="summary-heading"
      className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5"
    >
      <h2 id="summary-heading" className="text-sm font-semibold text-stone-900">
        Order summary
      </h2>

      {lines.length === 0 ? (
        <p className="mt-6 mb-2 text-center text-sm text-stone-500">Your cart is empty.</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-stone-100">
            {lines.map(({ product, productId, quantity }) => {
              const priced = quoteLine(productId);
              const name = product?.name ?? productId;
              return (
                <li key={productId} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-stone-900">{name}</p>
                    {priced && quote && quantity > 1 && (
                      <p className="text-xs text-stone-500 tabular-nums">
                        {formatMinor(priced.unitPriceMinor, quote.currency)} each
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <QuantityStepper
                      value={quantity}
                      max={product ? maxQuantity(product) : quantity}
                      name={name}
                      onChange={(q) => props.onQuantityChange(productId, q)}
                    />
                    <span className="w-20 text-right text-sm tabular-nums text-stone-900">
                      {/* Excl. VAT and before discount; discount, VAT and total are in the summary below. */}
                      {priced && quote ? formatMinor(priced.subtotalMinor, quote.currency) : '—'}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>

          <form
            className="mt-3 border-t border-stone-100 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              props.onApplyCoupon(couponInput.trim() || undefined);
            }}
          >
            <label htmlFor="coupon-code" className="block text-xs font-medium text-stone-600">
              Coupon code
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="coupon-code"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="e.g. WELCOME10"
                autoCapitalize="characters"
                className="min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm uppercase outline-none placeholder:normal-case focus-visible:border-stone-900 focus-visible:ring-2 focus-visible:ring-stone-900/15"
              />
              <button
                type="submit"
                className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-800 hover:border-stone-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
              >
                Apply
              </button>
            </div>
            {props.couponShortcuts.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Saved coupons">
                {props.couponShortcuts.map(({ code, expired }) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={couponInput.trim().toUpperCase() === code}
                    onClick={() => setCouponInput(code)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 ${
                      couponInput.trim().toUpperCase() === code
                        ? 'border-stone-900 bg-stone-900 text-white'
                        : 'border-stone-300 bg-white text-stone-700 hover:border-stone-500'
                    }`}
                  >
                    {code}
                    {expired && ' '}
                    {expired && <span className="font-normal opacity-70">(expired)</span>}
                  </button>
                ))}
              </div>
            )}
            {appliedCoupon && (
              <p
                className={`mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${props.couponError ? 'text-amber-800' : 'text-stone-600'}`}
              >
                {props.couponError ? (
                  <span>
                    <span className="font-mono font-medium">{appliedCoupon.toUpperCase()}</span> not applied:{' '}
                    {props.couponError}
                  </span>
                ) : (
                  <>
                    Applied:{' '}
                    <span className="font-mono font-medium text-stone-900">
                      {appliedCoupon.toUpperCase()}
                    </span>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCouponInput('');
                    props.onApplyCoupon(undefined);
                  }}
                  className="underline underline-offset-2 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-stone-900"
                >
                  Remove
                </button>
              </p>
            )}
          </form>

          <div className="mt-4 rounded-xl bg-stone-50 p-3" aria-busy={props.quoteLoading}>
            {quote ? (
              <Totals totals={quote} />
            ) : (
              <p className="text-sm text-stone-500">
                {props.quoteLoading
                  ? 'Calculating…'
                  : props.previewError
                    ? 'Totals appear once the problem below is fixed.'
                    : 'Enter a customer email to see totals.'}
              </p>
            )}
          </div>
        </>
      )}

      {(props.previewError ?? props.submitError) && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {props.submitError ?? props.previewError}
        </p>
      )}

      <button
        type="button"
        disabled={!props.canPlaceOrder || props.placing}
        onClick={props.onPlaceOrder}
        className="mt-4 w-full rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:bg-stone-300"
      >
        {props.placing ? 'Placing order…' : 'Place order'}
      </button>
      <p className="mt-2 text-center text-[11px] text-stone-500">
        Totals are calculated by the server. Stock and coupon are reserved until the payment window closes.
      </p>
    </section>
  );
}
