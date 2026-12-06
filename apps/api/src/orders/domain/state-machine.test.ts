import { type PaymentStatus } from '@orders/shared';
import { describe, expect, it } from 'vitest';
import { type OrderEvent, paymentRejection, transition } from './state-machine.js';

const ALL: PaymentStatus[] = ['pending', 'failed', 'paid', 'expired', 'refunded'];

const allowedFrom = (event: OrderEvent) => ALL.filter((from) => transition(event, from) !== null);

describe('transition (spec §5)', () => {
  it('[R-PAY-1] PAYMENT_SUCCEEDED moves pending or failed to paid/confirmed', () => {
    expect(transition('PAYMENT_SUCCEEDED', 'pending')).toEqual({
      paymentStatus: 'paid',
      orderStatus: 'confirmed',
    });
    expect(transition('PAYMENT_SUCCEEDED', 'failed')).toEqual({
      paymentStatus: 'paid',
      orderStatus: 'confirmed',
    });
    expect(allowedFrom('PAYMENT_SUCCEEDED')).toEqual(['pending', 'failed']);
  });

  it('[R-PAY-2] PAYMENT_FAILED moves pending or failed to failed and keeps the order pending', () => {
    for (const from of ['pending', 'failed'] as const) {
      expect(transition('PAYMENT_FAILED', from)).toEqual({ paymentStatus: 'failed', orderStatus: 'pending' });
    }
    expect(allowedFrom('PAYMENT_FAILED')).toEqual(['pending', 'failed']);
  });

  it('[R-PAY-3] EXPIRE moves pending or failed to expired/cancelled', () => {
    for (const from of ['pending', 'failed'] as const) {
      expect(transition('EXPIRE', from)).toEqual({ paymentStatus: 'expired', orderStatus: 'cancelled' });
    }
    expect(allowedFrom('EXPIRE')).toEqual(['pending', 'failed']);
  });

  it('[R-REF-1] REFUND moves only paid to refunded/refunded', () => {
    expect(transition('REFUND', 'paid')).toEqual({ paymentStatus: 'refunded', orderStatus: 'refunded' });
    expect(allowedFrom('REFUND')).toEqual(['paid']);
  });

  it('[R-IDM-2] terminal states accept no event', () => {
    const events: OrderEvent[] = ['PAYMENT_SUCCEEDED', 'PAYMENT_FAILED', 'EXPIRE', 'REFUND'];
    for (const terminal of ['expired', 'refunded'] as const) {
      for (const event of events) expect(transition(event, terminal)).toBeNull();
    }
  });
});

describe('paymentRejection (R-PAY-5)', () => {
  it('[R-PAY-5] rejects payment on paid or refunded orders with ORDER_NOT_PAYABLE', () => {
    expect(paymentRejection('paid')).toBe('ORDER_NOT_PAYABLE');
    expect(paymentRejection('refunded')).toBe('ORDER_NOT_PAYABLE');
  });

  it('[R-PAY-5] rejects payment on expired orders with ORDER_EXPIRED', () => {
    expect(paymentRejection('expired')).toBe('ORDER_EXPIRED');
  });

  it('[R-PAY-2] accepts payment while pending or failed', () => {
    expect(paymentRejection('pending')).toBeNull();
    expect(paymentRejection('failed')).toBeNull();
  });
});
