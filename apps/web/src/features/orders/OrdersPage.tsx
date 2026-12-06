import { type OrderSummary, PaymentStatus } from '@orders/shared';
import { useId, useState } from 'react';
import { z } from 'zod';
import { StatusBadge } from '../../components/StatusBadge.js';
import { errorMessage } from '../../lib/error-message.js';
import { formatMinor } from '../../lib/format-minor.js';
import { useOrders } from '../../lib/queries.js';
import { Link } from '../../lib/router.js';
import { useDebouncedValue } from '../../lib/use-debounced-value.js';

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const Email = z.string().trim().toLowerCase().pipe(z.email());
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900';
// Same focus treatment as the checkout inputs: darker border plus a soft ring, no offset outline.
const inputClass =
  'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus-visible:border-stone-900 focus-visible:ring-2 focus-visible:ring-stone-900/15';
/** Table columns from md up; below that each row is a stacked card. */
const columns = 'md:grid md:grid-cols-[7rem_minmax(0,1fr)_6.5rem_6.5rem_7rem_9rem] md:items-center md:gap-3';

export function OrdersPage() {
  const emailId = useId();
  const statusId = useId();
  const [emailInput, setEmailInput] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | ''>('');
  const debouncedEmail = useDebouncedValue(emailInput, 300);
  // Filter only by a complete email, so typing never triggers a 400.
  const email = Email.safeParse(debouncedEmail);
  const orders = useOrders({
    email: email.success ? email.data : undefined,
    paymentStatus: paymentStatus || undefined,
  });
  const items = orders.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Orders</h1>
          <p className="text-xs text-stone-500">
            Newest first. Open an order to pay, refund or follow its email.
          </p>
        </div>
        <div className="grid w-full gap-3 sm:w-auto sm:grid-cols-[16rem_11rem]">
          <div>
            <label htmlFor={emailId} className="mb-1 block text-xs font-medium text-stone-600">
              Customer email
            </label>
            <input
              id={emailId}
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="any customer"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor={statusId} className="mb-1 block text-xs font-medium text-stone-600">
              Payment status
            </label>
            <div className="relative">
              {/* Native arrow hidden (appearance-none) so the chevron can sit at the input's own padding. */}
              <select
                id={statusId}
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus | '')}
                className={`${inputClass} appearance-none pr-9`}
              >
                <option value="">All</option>
                {PaymentStatus.options.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-500"
              >
                <path
                  fillRule="evenodd"
                  d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
          </div>
        </div>
      </div>

      <section aria-label="Order list" className="mt-6">
        {orders.isPending ? (
          <p className="text-sm text-stone-500">Loading orders…</p>
        ) : orders.isError ? (
          <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {errorMessage(orders.error)}
          </p>
        ) : items.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-stone-300 p-6 text-center text-sm text-stone-500">
            No orders match.{' '}
            <Link href="/" className={`underline ${focusRing}`}>
              Place one in Checkout
            </Link>
            .
          </p>
        ) : (
          <>
            <div
              aria-hidden="true"
              className={`hidden px-4 pb-2 text-xs font-medium text-stone-500 ${columns}`}
            >
              <span>Order</span>
              <span>Customer</span>
              <span>Order status</span>
              <span>Payment</span>
              <span className="text-right">Total</span>
              <span>Created</span>
            </div>
            <div className="space-y-2 md:space-y-0 md:divide-y md:divide-stone-100 md:rounded-2xl md:border md:border-stone-200 md:bg-white">
              {items.map((order) => (
                <OrderRow key={order.id} order={order} />
              ))}
            </div>
            {orders.hasNextPage && (
              <button
                type="button"
                onClick={() => void orders.fetchNextPage()}
                disabled={orders.isFetchingNextPage}
                className={`mt-4 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:border-stone-500 disabled:opacity-50 sm:w-auto ${focusRing}`}
              >
                {orders.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            )}
          </>
        )}
      </section>
    </main>
  );
}

function OrderRow({ order }: { order: OrderSummary }) {
  return (
    <article
      aria-label={`Order ${order.id.slice(0, 8)}`}
      className={`relative rounded-2xl border border-stone-200 bg-white p-4 text-sm hover:bg-stone-50 md:rounded-none md:border-0 md:bg-transparent md:px-4 md:py-3 ${columns}`}
    >
      <Link
        href={`/orders/${order.id}`}
        className={`font-mono font-medium text-stone-900 after:absolute after:inset-0 after:content-[''] ${focusRing}`}
      >
        {order.id.slice(0, 8)}
      </Link>
      <span className="block truncate text-stone-700">{order.customerEmail}</span>
      <div className="mt-2 flex gap-2 md:contents">
        <span>
          <StatusBadge kind="order" status={order.orderStatus} />
        </span>
        <span>
          <StatusBadge kind="payment" status={order.paymentStatus} />
        </span>
      </div>
      <span className="mt-2 block font-medium tabular-nums text-stone-900 md:mt-0 md:text-right">
        {formatMinor(order.totalMinor, order.currency)}
      </span>
      <time dateTime={order.createdAt} className="block text-xs text-stone-500">
        {dateTime.format(new Date(order.createdAt))} · {order.itemCount}{' '}
        {order.itemCount === 1 ? 'line' : 'lines'}
      </time>
    </article>
  );
}
