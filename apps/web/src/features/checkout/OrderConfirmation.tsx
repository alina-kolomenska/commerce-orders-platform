import { type Order } from '@orders/shared';
import { formatMinor } from '../../lib/format-minor.js';
import { Link } from '../../lib/router.js';
import { Totals } from './Totals.js';

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function OrderConfirmation({ order, onNewOrder }: { order: Order; onNewOrder: () => void }) {
  return (
    <section
      aria-labelledby="order-placed-heading"
      className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 sm:p-5"
    >
      <h2 id="order-placed-heading" className="text-sm font-semibold text-emerald-900">
        Order placed
      </h2>
      <p className="mt-1 break-all font-mono text-xs text-emerald-900/80">{order.id}</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div>
          <dt className="text-stone-500">Order status</dt>
          <dd className="font-medium text-stone-900">{order.orderStatus}</dd>
        </div>
        <div>
          <dt className="text-stone-500">Payment</dt>
          <dd className="font-medium text-stone-900">{order.paymentStatus}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-stone-500">Pay before</dt>
          <dd className="font-medium text-stone-900">
            <time dateTime={order.expiresAt}>{time.format(new Date(order.expiresAt))}</time>
          </dd>
        </div>
      </dl>
      <ul className="mt-4 divide-y divide-emerald-200/70 text-sm">
        {order.lines.map((line) => (
          <li key={line.productId} className="flex justify-between gap-3 py-1.5">
            <span className="min-w-0 text-stone-700">
              {line.quantity} × {line.productName}
            </span>
            <span className="shrink-0 tabular-nums text-stone-900">
              {formatMinor(line.subtotalMinor, order.currency)}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3 rounded-xl bg-white p-3">
        <Totals totals={order} />
      </div>
      <Link
        href={`/orders/${order.id}`}
        className="mt-4 block w-full rounded-lg bg-stone-900 px-3 py-2 text-center text-sm font-medium text-white hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
      >
        Pay or view order →
      </Link>
      <button
        type="button"
        onClick={onNewOrder}
        className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:border-stone-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
      >
        Start a new order
      </button>
    </section>
  );
}
