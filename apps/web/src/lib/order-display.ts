import { type OrderStatus, type PaymentStatus } from '@orders/shared';

/**
 * Spec §10: an order still stored as pending/failed after its deadline can no longer be paid (R-PAY-4), so it is
 * shown as expired/cancelled until the worker commits the expiry.
 */
export function displayStatuses(
  order: { paymentStatus: PaymentStatus; orderStatus: OrderStatus },
  pastDeadline: boolean,
): { paymentStatus: PaymentStatus; orderStatus: OrderStatus } {
  const unpaid = order.paymentStatus === 'pending' || order.paymentStatus === 'failed';
  return pastDeadline && unpaid
    ? { paymentStatus: 'expired', orderStatus: 'cancelled' }
    : { paymentStatus: order.paymentStatus, orderStatus: order.orderStatus };
}
