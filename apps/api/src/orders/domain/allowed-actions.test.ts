import { describe, expect, it } from 'vitest';
import { allowedActions } from './allowed-actions.js';

const expiresAt = new Date('2026-12-05T12:10:00.000Z');
const before = new Date('2026-12-05T12:09:59.999Z');

describe('allowedActions (spec §5)', () => {
  it('[R-MGT-2] offers pay while pending or failed and before expiresAt', () => {
    expect(allowedActions({ paymentStatus: 'pending', expiresAt }, before)).toEqual(['pay']);
    expect(allowedActions({ paymentStatus: 'failed', expiresAt }, before)).toEqual(['pay']);
  });

  it('[R-PAY-4] offers nothing at or after expiresAt even before the expiry job runs', () => {
    expect(allowedActions({ paymentStatus: 'pending', expiresAt }, expiresAt)).toEqual([]);
  });

  it('[R-REF-1] offers refund only when paid', () => {
    expect(allowedActions({ paymentStatus: 'paid', expiresAt }, before)).toEqual(['refund']);
    expect(allowedActions({ paymentStatus: 'expired', expiresAt }, before)).toEqual([]);
    expect(allowedActions({ paymentStatus: 'refunded', expiresAt }, before)).toEqual([]);
  });
});
