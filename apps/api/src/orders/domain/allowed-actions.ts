import { type OrderAction, type PaymentStatus } from '@orders/shared';

/** Spec §5: `pay` while pending/failed and before expiresAt; `refund` when paid. */
export function allowedActions(
  order: { paymentStatus: PaymentStatus; expiresAt: Date },
  now: Date,
): OrderAction[] {
  if (order.paymentStatus === 'paid') return ['refund'];
  const payable = order.paymentStatus === 'pending' || order.paymentStatus === 'failed';
  return payable && now < order.expiresAt ? ['pay'] : [];
}
