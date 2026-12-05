import { describe, expect, it } from 'vitest';
import {
  MAX_STORED_AMOUNT_MINOR,
  OrderTooLargeError,
  VAT_RATE_BPS,
  calculateOrderTotals,
  roundHalfUpBps,
  type PricingLineInput,
} from './pricing.js';

const chair: PricingLineInput = {
  productId: 'chair',
  category: 'furniture',
  unitPriceMinor: 4999,
  quantity: 2,
};
const headphones: PricingLineInput = {
  productId: 'headphones',
  category: 'electronics',
  unitPriceMinor: 12999,
  quantity: 1,
};

describe('roundHalfUpBps', () => {
  it('[R-PRC-3] rounds half-up to the nearest minor unit', () => {
    expect(roundHalfUpBps(9998, 1000)).toBe(1000); // 999.8 ↑
    expect(roundHalfUpBps(8998, 2000)).toBe(1800); // 1799.6 ↑
    expect(roundHalfUpBps(12999, 2000)).toBe(2600); // 2599.8 ↑
    expect(roundHalfUpBps(1050, 2300)).toBe(242); // 241.5 ↑ (exact half goes up)
    expect(roundHalfUpBps(21997, 2000)).toBe(4399); // 4399.4 ↓
    expect(roundHalfUpBps(1, 5000)).toBe(1); // 0.5 ↑
    expect(roundHalfUpBps(1, 4999)).toBe(0); // 0.4999 ↓
    expect(roundHalfUpBps(0, 2000)).toBe(0);
    expect(roundHalfUpBps(12345, 0)).toBe(0);
    expect(roundHalfUpBps(12345, 10000)).toBe(12345);
  });

  it('[R-PRC-4] rejects non-integer, negative or out-of-range inputs', () => {
    expect(() => roundHalfUpBps(10.5, 2000)).toThrow(RangeError);
    expect(() => roundHalfUpBps(-1, 2000)).toThrow(RangeError);
    expect(() => roundHalfUpBps(100, 20.5)).toThrow(RangeError);
    expect(() => roundHalfUpBps(100, -1)).toThrow(RangeError);
    expect(() => roundHalfUpBps(100, 10001)).toThrow(RangeError);
    expect(() => roundHalfUpBps(Number.MAX_SAFE_INTEGER, 2000)).toThrow(RangeError);
    expect(() => roundHalfUpBps(Number.NaN, 2000)).toThrow(RangeError);
  });
});

describe('VAT rates', () => {
  it('[R-PRC-1] uses 20% for GB and 23% for IE, in basis points', () => {
    expect(VAT_RATE_BPS).toEqual({ GB: 2000, IE: 2300 });
  });
});

describe('calculateOrderTotals', () => {
  it('[R-PRC-2][R-PRC-3] matches the spec §4 worked example (GB, 10% furniture coupon → 26397)', () => {
    const quote = calculateOrderTotals({
      lines: [chair, headphones],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { discountPercentage: 10, category: 'furniture' },
    });

    expect(quote.lines).toEqual([
      {
        ...chair,
        subtotalMinor: 9998,
        discountMinor: 1000,
        netMinor: 8998,
        vatMinor: 1800,
        totalMinor: 10798,
      },
      {
        ...headphones,
        subtotalMinor: 12999,
        discountMinor: 0,
        netMinor: 12999,
        vatMinor: 2600,
        totalMinor: 15599,
      },
    ]);
    expect(quote.totals).toEqual({
      subtotalMinor: 22997,
      discountMinor: 1000,
      netMinor: 21997,
      vatMinor: 4400, // per-line sum; order-level VAT would be 4399 — do not "simplify"
      totalMinor: 26397,
    });
  });

  it('[R-PRC-1][R-PRC-3] rounds IE 23% VAT half-up per line (1050 → 242)', () => {
    const quote = calculateOrderTotals({
      lines: [{ productId: 'lock', category: null, unitPriceMinor: 1050, quantity: 1 }],
      vatRateBps: VAT_RATE_BPS.IE,
      coupon: null,
    });
    expect(quote.totals).toEqual({
      subtotalMinor: 1050,
      discountMinor: 0,
      netMinor: 1050,
      vatMinor: 242,
      totalMinor: 1292,
    });
  });

  it('[R-PRC-3] rounds an exact-half discount up (15% of 10 → 1.5 → 2)', () => {
    const quote = calculateOrderTotals({
      lines: [{ productId: 'x', category: null, unitPriceMinor: 10, quantity: 1 }],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { discountPercentage: 15, category: null },
    });
    expect(quote.lines[0]?.discountMinor).toBe(2);
    expect(quote.totals.netMinor).toBe(8);
  });

  it('[R-PRC-2] a 100% coupon gives net 0, VAT 0 and total 0', () => {
    const quote = calculateOrderTotals({
      lines: [chair, headphones],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { discountPercentage: 100, category: null },
    });
    expect(quote.totals).toEqual({
      subtotalMinor: 22997,
      discountMinor: 22997,
      netMinor: 0,
      vatMinor: 0,
      totalMinor: 0,
    });
  });

  it('[R-CPN-4] a coupon without category applies to every line', () => {
    const quote = calculateOrderTotals({
      lines: [chair, headphones, { productId: 'gift', category: null, unitPriceMinor: 2500, quantity: 1 }],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { discountPercentage: 10, category: null },
    });
    expect(quote.lines.map((l) => l.discountMinor)).toEqual([1000, 1300, 250]);
  });

  it('[R-CPN-4] a category coupon never applies to uncategorised products', () => {
    const quote = calculateOrderTotals({
      lines: [{ productId: 'gift', category: null, unitPriceMinor: 2500, quantity: 1 }, chair],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { discountPercentage: 10, category: 'furniture' },
    });
    expect(quote.lines.map((l) => l.discountMinor)).toEqual([0, 1000]);
  });

  it('[R-PRC-3][R-PRC-4] lines add up to totals and every amount is an integer', () => {
    const quote = calculateOrderTotals({
      lines: [
        { productId: 'a', category: 'furniture', unitPriceMinor: 333, quantity: 7 },
        { productId: 'b', category: 'electronics', unitPriceMinor: 1, quantity: 3 },
        { productId: 'c', category: null, unitPriceMinor: 9999, quantity: 13 },
      ],
      vatRateBps: VAT_RATE_BPS.IE,
      coupon: { discountPercentage: 33, category: null },
    });
    const sum = (k: 'subtotalMinor' | 'discountMinor' | 'netMinor' | 'vatMinor' | 'totalMinor') =>
      quote.lines.reduce((acc, l) => acc + l[k], 0);

    for (const line of quote.lines) {
      for (const v of [
        line.subtotalMinor,
        line.discountMinor,
        line.netMinor,
        line.vatMinor,
        line.totalMinor,
      ]) {
        expect(Number.isSafeInteger(v)).toBe(true);
      }
      expect(line.netMinor).toBe(line.subtotalMinor - line.discountMinor);
      expect(line.totalMinor).toBe(line.netMinor + line.vatMinor);
      expect(line.discountMinor).toBeGreaterThanOrEqual(0);
      expect(line.discountMinor).toBeLessThanOrEqual(line.subtotalMinor);
    }
    expect(quote.totals).toEqual({
      subtotalMinor: sum('subtotalMinor'),
      discountMinor: sum('discountMinor'),
      netMinor: sum('netMinor'),
      vatMinor: sum('vatMinor'),
      totalMinor: sum('totalMinor'),
    });
  });

  it('[R-PRC-4] rejects non-integer prices, quantities, rates and coupon percentages', () => {
    const base = { vatRateBps: VAT_RATE_BPS.GB, coupon: null };
    expect(() => calculateOrderTotals({ ...base, lines: [{ ...chair, unitPriceMinor: 49.99 }] })).toThrow(
      RangeError,
    );
    expect(() => calculateOrderTotals({ ...base, lines: [{ ...chair, quantity: 1.5 }] })).toThrow(RangeError);
    expect(() => calculateOrderTotals({ ...base, lines: [{ ...chair, quantity: 0 }] })).toThrow(RangeError);
    expect(() => calculateOrderTotals({ ...base, vatRateBps: 20.5, lines: [chair] })).toThrow(RangeError);
    expect(() =>
      calculateOrderTotals({ ...base, lines: [chair], coupon: { discountPercentage: 10.5, category: null } }),
    ).toThrow(RangeError);
    expect(() =>
      calculateOrderTotals({ ...base, lines: [chair], coupon: { discountPercentage: 101, category: null } }),
    ).toThrow(RangeError);
  });

  it('[R-ORD-5] accepts an order whose total is exactly the PostgreSQL integer maximum', () => {
    expect(MAX_STORED_AMOUNT_MINOR).toBe(2_147_483_647);
    const quote = calculateOrderTotals({
      lines: [{ productId: 'x', category: null, unitPriceMinor: MAX_STORED_AMOUNT_MINOR, quantity: 1 }],
      vatRateBps: 0,
      coupon: null,
    });
    expect(quote.totals.totalMinor).toBe(MAX_STORED_AMOUNT_MINOR);
  });

  it('[R-ORD-5] rejects an order whose subtotal exceeds the PostgreSQL integer maximum', () => {
    expect(() =>
      calculateOrderTotals({
        lines: [{ productId: 'x', category: null, unitPriceMinor: 1_100_000_000, quantity: 2 }],
        vatRateBps: VAT_RATE_BPS.GB,
        coupon: { discountPercentage: 100, category: null }, // total would be 0, subtotal is still too large
      }),
    ).toThrow(OrderTooLargeError);
  });

  it('[R-ORD-5] reports ORDER_TOO_LARGE (not a range error) when a line subtotal exceeds the integer maximum', () => {
    expect(() =>
      calculateOrderTotals({
        lines: [{ productId: 'x', category: null, unitPriceMinor: 2_000_000_000, quantity: 10_000_000 }],
        vatRateBps: VAT_RATE_BPS.GB,
        coupon: null,
      }),
    ).toThrow(OrderTooLargeError);
  });

  it('[R-ORD-5] rejects an order whose total (incl. VAT) exceeds the PostgreSQL integer maximum', () => {
    try {
      calculateOrderTotals({
        lines: [{ productId: 'x', category: null, unitPriceMinor: 2_000_000_000, quantity: 1 }],
        vatRateBps: VAT_RATE_BPS.GB,
        coupon: null,
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(OrderTooLargeError);
      expect((error as OrderTooLargeError).code).toBe('ORDER_TOO_LARGE');
    }
  });
});
