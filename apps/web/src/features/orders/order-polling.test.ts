import { describe, expect, it } from 'vitest';
import { order } from '../../test/fixtures.js';
import { formatCountdown, orderPollInterval } from './order-polling.js';

const notification = {
  id: '0b6f6d1e-9a3c-4b2e-8d4f-0a1b2c3d4e5f',
  type: 'order_confirmation' as const,
  status: 'pending' as const,
  attemptCount: 0,
  lastError: null,
  sentAt: null,
  subject: 's',
  body: 'b',
};

describe('orderPollInterval', () => {
  const paid = {
    ...order,
    paymentStatus: 'paid' as const,
    orderStatus: 'confirmed' as const,
    paidAt: '2026-12-05T12:01:00.000Z',
  };
  const soonAfterPayment = new Date('2026-12-05T12:01:30.000Z').getTime();

  it('[R-EML-5] polls fast while a confirmation email is pending or retrying', () => {
    expect(orderPollInterval({ ...paid, notifications: [notification] }, soonAfterPayment)).toBe(1_000);
    expect(
      orderPollInterval(
        { ...paid, notifications: [{ ...notification, status: 'retrying' }] },
        soonAfterPayment,
      ),
    ).toBe(1_000);
  });

  it('[R-EML-5] gives up on an email still in flight 5 minutes after payment (e.g. no worker is running)', () => {
    const inFlight = { ...paid, notifications: [{ ...notification, status: 'retrying' as const }] };
    // The outbox sweep (2 min threshold, every 60 s) may still recover it inside the window.
    expect(orderPollInterval(inFlight, new Date('2026-12-05T12:05:59.000Z').getTime())).toBe(1_000);
    expect(orderPollInterval(inFlight, new Date('2026-12-05T12:06:00.001Z').getTime())).toBe(false);
  });

  // The fixture order expires at 12:10:00Z.
  const beforeExpiry = new Date('2026-12-05T12:05:00.000Z').getTime();

  it('[R-PAY-3] polls slowly while the order is unpaid, so a worker expiry shows up', () => {
    expect(orderPollInterval(order, beforeExpiry)).toBe(5_000);
    expect(orderPollInterval({ ...order, paymentStatus: 'failed' }, beforeExpiry)).toBe(5_000);
    // Shortly after expiresAt the worker (or the 60 s reconcile sweep) is still expected to catch up.
    expect(orderPollInterval(order, new Date('2026-12-05T12:11:00.000Z').getTime())).toBe(5_000);
  });

  it('[R-PAY-3] gives up on an unpaid order 2 minutes past expiresAt (e.g. no worker is running)', () => {
    expect(orderPollInterval(order, new Date('2026-12-05T12:12:00.001Z').getTime())).toBe(false);
  });

  it('stops polling once nothing is in flight', () => {
    const sent = { ...notification, status: 'sent' as const, sentAt: '2026-12-05T12:01:00.000Z' };
    expect(orderPollInterval({ ...order, paymentStatus: 'paid', notifications: [sent] })).toBe(false);
    expect(
      orderPollInterval({
        ...order,
        paymentStatus: 'paid',
        notifications: [{ ...sent, status: 'failed', sentAt: null }],
      }),
    ).toBe(false);
    expect(orderPollInterval({ ...order, paymentStatus: 'expired', orderStatus: 'cancelled' })).toBe(false);
    expect(orderPollInterval(undefined)).toBe(false);
  });
});

describe('formatCountdown', () => {
  it('formats the remaining time as m:ss and clamps at zero', () => {
    expect(formatCountdown(600_000)).toBe('10:00');
    expect(formatCountdown(61_001)).toBe('1:02');
    expect(formatCountdown(999)).toBe('0:01');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-5_000)).toBe('0:00');
  });
});
