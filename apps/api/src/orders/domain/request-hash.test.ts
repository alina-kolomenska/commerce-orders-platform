import { describe, expect, it } from 'vitest';
import { requestHash } from './request-hash.js';

const base = {
  email: 'a@b.co',
  items: [
    { productId: 'p2', quantity: 1 },
    { productId: 'p1', quantity: 3 },
  ],
  couponCode: 'FURN10',
};

describe('requestHash', () => {
  it('[R-IDM-1] is a sha256 hex digest', () => {
    expect(requestHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('[R-IDM-1] ignores line order', () => {
    expect(requestHash({ ...base, items: [...base.items].reverse() })).toBe(requestHash(base));
  });

  it('[R-IDM-1] differs when quantity, product, email or coupon differ', () => {
    const hash = requestHash(base);
    expect(requestHash({ ...base, items: [{ productId: 'p1', quantity: 3 }] })).not.toBe(hash);
    expect(requestHash({ ...base, items: [base.items[0]!, { productId: 'p1', quantity: 4 }] })).not.toBe(
      hash,
    );
    expect(requestHash({ ...base, email: 'c@b.co' })).not.toBe(hash);
    expect(requestHash({ ...base, couponCode: undefined })).not.toBe(hash);
  });
});
