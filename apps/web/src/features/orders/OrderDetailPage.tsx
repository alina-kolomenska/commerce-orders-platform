import { type EmailNotification, type Order, OrderId, type PaymentAttempt } from '@orders/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { QueryError } from '../../components/QueryError.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, isRetryable } from '../../lib/error-message.js';
import { formatMinor } from '../../lib/format-minor.js';
import { displayStatuses } from '../../lib/order-display.js';
import { queryKeys, useOrder, usePayOrder, useRefundOrder } from '../../lib/queries.js';
import { Link } from '../../lib/router.js';
import { Totals } from '../checkout/Totals.js';
import { Countdown } from './Countdown.js';

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });
const formatTime = (iso: string) => dateTime.format(new Date(iso));

const card = 'rounded-2xl border border-stone-200 bg-white p-4 sm:p-5';
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900';

export function OrderDetailPage({ orderId }: { orderId: string }) {
  // A malformed id can never exist; answer "not found" locally instead of showing the API's 400.
  const validId = OrderId.safeParse(orderId).success;
  const order = useOrder(orderId, { enabled: validId });

  return (
    <>
      <PageHeader
        title={order.data ? `Order ${order.data.id.slice(0, 8)}` : 'Order'}
        description="Pay, refund or check the email."
        actions={
          <Link href="/orders" className={`text-sm text-stone-600 hover:text-stone-900 ${focusRing}`}>
            ← All orders
          </Link>
        }
      />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {!validId ? (
          <QueryError
            className="mt-6"
            message={errorMessage(new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found'))}
          />
        ) : order.data ? (
          <>
            {/* A failed poll keeps the last known order on screen instead of replacing it. */}
            {order.isRefetchError && (
              <QueryError
                className="mt-4"
                message={`Could not refresh this order: ${errorMessage(order.error)}`}
                onRetry={isRetryable(order.error) ? () => void order.refetch() : undefined}
              />
            )}
            <OrderDetail order={order.data} />
          </>
        ) : order.isError ? (
          <QueryError
            className="mt-6"
            message={errorMessage(order.error)}
            onRetry={isRetryable(order.error) ? () => void order.refetch() : undefined}
          />
        ) : (
          <p className="mt-6 text-sm text-stone-500" aria-busy="true">
            Loading order…
          </p>
        )}
      </main>
    </>
  );
}

function OrderDetail({ order }: { order: Order }) {
  return (
    <div className="mt-4 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <p className="min-w-0 break-all font-mono text-xs text-stone-500">{order.id}</p>
        <p className="min-w-0 text-sm break-words text-stone-600">
          {order.customer.name} · {order.customer.email}
          <br />
          <span className="text-xs text-stone-500">
            Placed <time dateTime={order.createdAt}>{formatTime(order.createdAt)}</time>
          </span>
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <StatusPanel order={order} />
          <LinesPanel order={order} />
        </div>
        <div className="space-y-6">
          <AttemptsPanel attempts={order.paymentAttempts} />
          <EmailPanel notifications={order.notifications} paid={order.paidAt !== null} />
        </div>
      </div>
    </div>
  );
}

function StatusPanel({ order }: { order: Order }) {
  const queryClient = useQueryClient();
  const pay = usePayOrder(order.id);
  const refund = useRefundOrder(order.id);
  const busy = pay.isPending || refund.isPending;
  const canPay = order.allowedActions.includes('pay');
  const canRefund = order.allowedActions.includes('refund');
  // The server stops offering `pay` at the deadline (its clock), so that decides here, not the browser's.
  const shown = displayStatuses(order, !canPay);
  const actionError = pay.isError ? pay.error : refund.isError ? refund.error : null;
  // Starting one action clears the other's outcome, so an old error never sits next to a new result.
  const startPay = (outcome: 'succeeded' | 'failed') => {
    refund.reset();
    pay.mutate(outcome);
  };
  const startRefund = () => {
    pay.reset();
    refund.mutate(undefined);
  };

  // At zero the server stops offering `pay`; refetch so the buttons follow allowedActions.
  const onElapsed = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: queryKeys.order(order.id) }),
    [queryClient, order.id],
  );

  return (
    <section aria-label="Status" className={card}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-stone-500">Order</dt>
          <dd className="mt-1">
            <StatusBadge kind="order" status={shown.orderStatus} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Payment</dt>
          <dd className="mt-1">
            <StatusBadge kind="payment" status={shown.paymentStatus} />
          </dd>
        </div>
        {canPay && (
          <div className="col-span-2 sm:col-span-1">
            <dt className="text-xs text-stone-500">Pay within</dt>
            <dd className="mt-1 text-lg font-semibold">
              <Countdown deadline={order.expiresAt} onElapsed={onElapsed} />
            </dd>
          </div>
        )}
      </dl>

      <StatusNote order={order} canPay={canPay} />

      {(canPay || canRefund) && (
        // Disabled at once (no double submit); the dim waits 150 ms (transition delay) so fast requests don't flash.
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          {canPay && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => startPay('succeeded')}
                className={`rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700 transition-opacity delay-150 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
              >
                Simulate successful payment
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => startPay('failed')}
                className={`rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:border-stone-500 transition-opacity delay-150 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
              >
                Simulate failed payment
              </button>
            </>
          )}
          {canRefund && (
            <button
              type="button"
              disabled={busy}
              onClick={startRefund}
              className={`rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-medium text-rose-800 hover:border-rose-500 transition-opacity delay-150 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
            >
              Refund order
            </button>
          )}
        </div>
      )}

      {/* Screen readers only: a visible line would flash for fast requests. Always mounted, so changes are announced. */}
      <div role="status" className="sr-only">
        {refund.isPending
          ? 'Refunding…'
          : pay.isPending
            ? pay.variables === 'failed'
              ? 'Recording failed payment…'
              : 'Processing payment…'
            : ''}
      </div>

      {actionError && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {errorMessage(actionError)}
        </p>
      )}
    </section>
  );
}

function StatusNote({ order, canPay }: { order: Order; canPay: boolean }) {
  const note = (text: string) => <p className="mt-3 text-sm text-stone-600">{text}</p>;
  switch (order.paymentStatus) {
    case 'paid':
      return order.paidAt ? note(`Paid ${formatTime(order.paidAt)}.`) : null;
    case 'refunded':
      return note(
        `Refunded${order.refundedAt ? ` ${formatTime(order.refundedAt)}` : ''}. Stock and coupon were released.`,
      );
    case 'expired':
      return note(
        `Payment window closed${order.expiredAt ? ` ${formatTime(order.expiredAt)}` : ''}. Stock and coupon were released.`,
      );
    default:
      return canPay
        ? note('Unpaid orders expire automatically when the timer runs out.')
        : note('Payment window closed. Releasing stock and coupon…');
  }
}

function LinesPanel({ order }: { order: Order }) {
  const money = (minor: number) => formatMinor(minor, order.currency);
  return (
    <section aria-labelledby="lines-heading" className={card}>
      <h2 id="lines-heading" className="text-sm font-semibold text-stone-900">
        Items
      </h2>
      <ul className="mt-3 divide-y divide-stone-100 text-sm">
        {order.lines.map((line) => (
          <li key={line.productId} className="flex justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="font-medium text-stone-900">{line.productName}</p>
              <p className="text-xs text-stone-500">
                {line.quantity} × {money(line.unitPriceMinor)} excl. VAT
                {line.discountMinor > 0 && ` · −${money(line.discountMinor)} discount`}
              </p>
            </div>
            <span className="shrink-0 tabular-nums text-stone-900">{money(line.subtotalMinor)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 border-t border-stone-200 pt-3">
        <Totals totals={order} />
      </div>
    </section>
  );
}

function AttemptsPanel({ attempts }: { attempts: PaymentAttempt[] }) {
  // The API returns attempts oldest first (createdAt, id); show the latest outcome on top.
  const newestFirst = [...attempts].reverse();
  return (
    <section aria-labelledby="attempts-heading" className={card}>
      <details open className="group">
        <summary
          className={`flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden ${focusRing}`}
        >
          <h2 id="attempts-heading" className="text-sm font-semibold text-stone-900">
            Payment attempts
          </h2>
          <span className="flex items-center gap-1.5 text-xs text-stone-500">
            {attempts.length} {attempts.length === 1 ? 'attempt' : 'attempts'}
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="size-4 transition-transform group-open:rotate-180"
            >
              <path
                fillRule="evenodd"
                d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                clipRule="evenodd"
              />
            </svg>
          </span>
        </summary>
        {attempts.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No payment attempts yet.</p>
        ) : (
          <ol className="mt-3 space-y-2 text-sm">
            {newestFirst.map((attempt) => (
              <li key={attempt.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className={attempt.outcome === 'succeeded' ? 'text-emerald-800' : 'text-rose-800'}>
                    {attempt.outcome === 'succeeded' ? 'Succeeded' : 'Failed'}
                  </p>
                  {attempt.failureReason && <p className="text-xs text-stone-500">{attempt.failureReason}</p>}
                </div>
                <time dateTime={attempt.createdAt} className="shrink-0 text-xs text-stone-500">
                  {formatTime(attempt.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}

function EmailPanel({ notifications, paid }: { notifications: EmailNotification[]; paid: boolean }) {
  return (
    <section aria-labelledby="email-heading" className={card}>
      <h2 id="email-heading" className="text-sm font-semibold text-stone-900">
        Confirmation email
      </h2>
      {notifications.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">
          {paid ? 'No confirmation email recorded.' : 'Sent after a successful payment.'}
        </p>
      ) : (
        notifications.map((n) => (
          <div key={n.id} className="mt-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge kind="email" status={n.status} />
              <span className="text-xs text-stone-500">
                {n.attemptCount} {n.attemptCount === 1 ? 'attempt' : 'attempts'}
              </span>
              {n.sentAt && (
                <span className="text-xs text-stone-500">
                  · delivered <time dateTime={n.sentAt}>{formatTime(n.sentAt)}</time>
                </span>
              )}
            </div>
            {/* The API keeps lastError after a retry succeeds; once sent it is history, not a problem. */}
            {n.lastError &&
              (n.status === 'sent' ? (
                <p className="text-xs text-stone-500">Earlier attempt failed: {n.lastError}</p>
              ) : (
                <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">
                  Last error: {n.lastError}
                </p>
              ))}
            <details className="rounded-lg border border-stone-200" open>
              <summary
                className={`cursor-pointer px-2.5 py-1.5 text-xs font-medium text-stone-700 ${focusRing}`}
              >
                {n.subject}
              </summary>
              <pre className="overflow-x-auto whitespace-pre-wrap border-t border-stone-200 bg-stone-50 px-2.5 py-2 font-mono text-xs text-stone-800">
                {n.body}
              </pre>
            </details>
          </div>
        ))
      )}
    </section>
  );
}
