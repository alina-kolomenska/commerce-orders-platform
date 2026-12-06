import { type OrderStatus, type PaymentStatus } from '@orders/shared';

export type OrderEvent = 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED' | 'EXPIRE' | 'REFUND';

export interface OrderState {
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
}

const TABLE: Record<OrderEvent, { from: readonly PaymentStatus[]; to: OrderState }> = {
  PAYMENT_SUCCEEDED: { from: ['pending', 'failed'], to: { paymentStatus: 'paid', orderStatus: 'confirmed' } },
  PAYMENT_FAILED: { from: ['pending', 'failed'], to: { paymentStatus: 'failed', orderStatus: 'pending' } },
  EXPIRE: { from: ['pending', 'failed'], to: { paymentStatus: 'expired', orderStatus: 'cancelled' } },
  REFUND: { from: ['paid'], to: { paymentStatus: 'refunded', orderStatus: 'refunded' } },
};

/** Spec §5: the target state, or null when the event is not allowed from `from` (409 / job no-op). */
export function transition(event: OrderEvent, from: PaymentStatus): OrderState | null {
  const row = TABLE[event];
  return row.from.includes(from) ? { ...row.to } : null;
}

/** R-PAY-5: why a payment attempt is refused in this state, or null if the order is payable. */
export function paymentRejection(status: PaymentStatus): 'ORDER_NOT_PAYABLE' | 'ORDER_EXPIRED' | null {
  if (status === 'expired') return 'ORDER_EXPIRED';
  return transition('PAYMENT_SUCCEEDED', status) ? null : 'ORDER_NOT_PAYABLE';
}
