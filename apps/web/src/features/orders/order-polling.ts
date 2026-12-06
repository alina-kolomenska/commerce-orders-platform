import { type Order } from '@orders/shared';

const EMAIL_IN_FLIGHT_MS = 1_000;
const AWAITING_PAYMENT_MS = 5_000;
/** Two reconcile intervals (spec §7): after this the worker is evidently not running, so stop polling. */
const EXPIRY_GRACE_MS = 120_000;
/** Retries take ~30 s and the outbox sweep recovers within ~3 min; past this, stop instead of polling forever. */
const EMAIL_POLL_WINDOW_MS = 5 * 60_000;

/** Poll only while something async is in flight (an email retry or a pending expiry); `false` stops. */
export function orderPollInterval(order: Order | undefined, now: number = Date.now()): number | false {
  if (!order) return false;
  if (order.notifications.some((n) => n.status === 'pending' || n.status === 'retrying')) {
    const paidAt = new Date(order.paidAt ?? order.createdAt).getTime();
    return now <= paidAt + EMAIL_POLL_WINDOW_MS ? EMAIL_IN_FLIGHT_MS : false;
  }
  if (order.paymentStatus === 'pending' || order.paymentStatus === 'failed') {
    return now <= new Date(order.expiresAt).getTime() + EXPIRY_GRACE_MS ? AWAITING_PAYMENT_MS : false;
  }
  return false;
}

/** Remaining time as m:ss, rounded up so "0:00" only shows once the deadline has passed. */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
