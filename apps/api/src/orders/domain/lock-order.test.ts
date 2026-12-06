import { describe, expect, it } from 'vitest';
import { byProductIdForLocking } from './lock-order.js';

describe('byProductIdForLocking (spec §8)', () => {
  it('[R-STK-4] sorts by code unit, not by the en_US collation that ignores punctuation', () => {
    const ids = ['prod_standing_desk', 'prod_desk_lamp', 'prodA', 'prod-z'];
    const sorted = ids.map((productId) => ({ productId })).sort(byProductIdForLocking);
    expect(sorted.map((l) => l.productId)).toEqual([
      'prod-z',
      'prodA',
      'prod_desk_lamp',
      'prod_standing_desk',
    ]);
  });
});
