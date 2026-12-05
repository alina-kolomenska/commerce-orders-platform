import { type Currency, type Product } from '@orders/shared';
import { formatMinor } from '../../lib/format-minor.js';

const MAX_LINE_QUANTITY = 100; // R-ORD-1

/** Most a customer may put in the cart: backorder products are only capped by R-ORD-1. */
export function maxQuantity(product: Product): number {
  return product.allowSellingWhenOutOfStock
    ? MAX_LINE_QUANTITY
    : Math.max(0, Math.min(MAX_LINE_QUANTITY, product.inStock));
}

type Badge = { label: string; tone: string };

function stockBadge(product: Product, currency: Currency): Badge {
  if (product.priceMinor === null)
    return { label: `Not sold in ${currency}`, tone: 'bg-stone-100 text-stone-600' };
  if (product.inStock > 0) {
    return product.inStock <= 5 && !product.allowSellingWhenOutOfStock
      ? { label: `Only ${product.inStock} left`, tone: 'bg-amber-50 text-amber-800' }
      : { label: 'In stock', tone: 'bg-emerald-50 text-emerald-800' };
  }
  return product.allowSellingWhenOutOfStock
    ? { label: 'Backorder', tone: 'bg-sky-50 text-sky-800' }
    : { label: 'Out of stock', tone: 'bg-rose-50 text-rose-800' };
}

interface Props {
  product: Product;
  currency: Currency;
  quantity: number;
  onQuantityChange: (quantity: number) => void;
}

export function ProductCard({ product, currency, quantity, onQuantityChange }: Props) {
  const titleId = `product-${product.id}`;
  const badge = stockBadge(product, currency);
  const max = maxQuantity(product);
  const sellable = product.priceMinor !== null && max > 0;

  return (
    <article
      aria-labelledby={titleId}
      className={`flex flex-col rounded-2xl border border-stone-200 bg-white p-4 ${sellable ? '' : 'opacity-70'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 id={titleId} className="text-sm font-semibold text-stone-900">
          {product.name}
        </h3>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.tone}`}>
          {badge.label}
        </span>
      </div>
      <p className="mt-1 text-xs text-stone-500">{product.shortDescription}</p>
      {product.category && (
        <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-stone-400">
          {product.category}
        </p>
      )}
      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <div>
          {product.priceMinor !== null ? (
            <>
              <p className="text-base font-semibold tabular-nums text-stone-900">
                {formatMinor(product.priceMinor, currency)}
              </p>
              <p className="text-[11px] text-stone-500">excl. VAT</p>
            </>
          ) : (
            <p className="text-xs text-stone-500">Unavailable</p>
          )}
        </div>
        {product.priceMinor !== null &&
          (quantity === 0 ? (
            <button
              type="button"
              disabled={!sellable}
              onClick={() => onQuantityChange(1)}
              aria-label={`Add to cart: ${product.name}`}
              className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:bg-stone-300"
            >
              Add to cart
            </button>
          ) : (
            <QuantityStepper value={quantity} max={max} onChange={onQuantityChange} name={product.name} />
          ))}
      </div>
    </article>
  );
}

export function QuantityStepper({
  value,
  max,
  name,
  onChange,
}: {
  value: number;
  max: number;
  name: string;
  onChange: (quantity: number) => void;
}) {
  const button =
    'grid size-7 place-items-center rounded-md text-stone-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-stone-900 disabled:text-stone-300 disabled:hover:bg-transparent';
  return (
    <div className="flex items-center gap-1 rounded-lg border border-stone-300 p-0.5">
      <button
        type="button"
        className={button}
        onClick={() => onChange(value - 1)}
        aria-label={`Decrease quantity: ${name}`}
      >
        −
      </button>
      <span className="min-w-6 text-center text-sm tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className={button}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        aria-label={`Increase quantity: ${name}`}
      >
        +
      </button>
    </div>
  );
}
