import { type EmailNotification, type Order, OrderId, type PaymentAttempt } from '@orders/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { StatusBadge } from '../../components/StatusBadge.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/error-message.js';
import { formatMinor } from '../../lib/format-minor.js';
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
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <Link href="/orders" className={`text-sm text-stone-600 hover:text-stone-900 ${focusRing}`}>
        ← All orders
      </Link>
      {!validId ? (
        <p role="alert" className="mt-6 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {errorMessage(new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found'))}
        </p>
      ) : order.isPending ? (
        <p className="mt-6 text-sm text-stone-500">Loading order…</p>
      ) : order.isError ? (
        <p role="alert" className="mt-6 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {errorMessage(order.error)}
        </p>
      ) : (
        <OrderDetail order={order.data} />
      )}
    </main>
  );
}

function OrderDetail({ order }: { order: Order }) {
  return (
    <div className="mt-4 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Order {order.id.slice(0, 8)}</h1>
          <p className="mt-0.5 break-all font-mono text-xs text-stone-500">{order.id}</p>
        </div>
        <p className="text-sm text-stone-600">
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
            <StatusBadge kind="order" status={order.orderStatus} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Payment</dt>
          <dd className="mt-1">
            <StatusBadge kind="payment" status={order.paymentStatus} />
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
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          {canPay && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => startPay('succeeded')}
                className={`rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
              >
                Simulate successful payment
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => startPay('failed')}
                className={`rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:border-stone-500 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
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
              className={`rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-medium text-rose-800 hover:border-rose-500 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
            >
              Refund order
            </button>
          )}
        </div>
      )}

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
        ? note('Unpaid orders expire automatically 10 minutes after they are placed.')
        : note('Payment window closed. Waiting for the expiry to be recorded…');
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
            <div>
              <p className="font-medium text-stone-900">{line.productName}</p>
              <p className="text-xs text-stone-500">
                {line.quantity} × {money(line.unitPriceMinor)} excl. VAT
                {line.discountMinor > 0 && ` · −${money(line.discountMinor)} discount`}
              </p>
            </div>
            <span className="tabular-nums text-stone-900">{money(line.totalMinor)}</span>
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
  return (
    <section aria-labelledby="attempts-heading" className={card}>
      <h2 id="attempts-heading" className="text-sm font-semibold text-stone-900">
        Payment attempts
      </h2>
      {attempts.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">No payment attempts yet.</p>
      ) : (
        <ol className="mt-3 space-y-2 text-sm">
          {attempts.map((attempt) => (
            <li key={attempt.id} className="flex items-start justify-between gap-3">
              <div>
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
                  · sent <time dateTime={n.sentAt}>{formatTime(n.sentAt)}</time>
                </span>
              )}
            </div>
            {n.lastError && (
              <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">
                Last error: {n.lastError}
              </p>
            )}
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
