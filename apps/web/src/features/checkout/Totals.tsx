import { type OrderTotals } from '@orders/shared';
import { formatMinor } from '../../lib/format-minor.js';

/** Server-computed totals (spec §10): subtotal, discount with coupon, net, VAT with rate, total. */
export function Totals({ totals }: { totals: OrderTotals }) {
  const money = (minor: number) => formatMinor(minor, totals.currency);
  return (
    <dl className="space-y-1.5 text-sm">
      <Row label="Subtotal" value={money(totals.subtotalMinor)} />
      {totals.coupon && (
        <Row
          label={`Discount (${totals.coupon.code}, ${totals.coupon.discountPercentage}%${
            totals.coupon.category ? ` on ${totals.coupon.category}` : ''
          })`}
          value={`−${money(totals.discountMinor)}`}
          className="text-emerald-700"
        />
      )}
      <Row label="Net" value={money(totals.netMinor)} />
      <Row
        label={`VAT ${totals.vatRateBps / 100}% (${totals.deliveryCountry})`}
        value={money(totals.vatMinor)}
      />
      <div className="flex items-baseline justify-between border-t border-stone-200 pt-2.5 text-base font-semibold text-stone-900">
        <dt>Total</dt>
        <dd className="shrink-0 whitespace-nowrap tabular-nums">{money(totals.totalMinor)}</dd>
      </div>
    </dl>
  );
}

function Row({
  label,
  value,
  className = 'text-stone-600',
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${className}`}>
      <dt>{label}</dt>
      <dd className="shrink-0 whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  );
}
