import { type Country, type ProductCategory } from '@orders/shared';

/** Order pricing (spec §4): integer minor units, basis-point rates, half-up rounding per line. Server-only. */

/** Largest value a PostgreSQL `integer` column can hold (R-ORD-5). */
export const MAX_STORED_AMOUNT_MINOR = 2_147_483_647;

const BPS_DENOMINATOR = 10_000;
const MAX_RATE_BPS = 10_000;

/** VAT rates per delivery country, in basis points (R-PRC-1). */
export const VAT_RATE_BPS = { GB: 2000, IE: 2300 } as const satisfies Record<Country, number>;

export interface PricingLineInput {
  productId: string;
  category: ProductCategory | null;
  unitPriceMinor: number;
  quantity: number;
}

export interface PricingCoupon {
  /** Integer 1–100 (R-CPN-7). */
  discountPercentage: number;
  /** `null` applies to every line (R-CPN-4). */
  category: ProductCategory | null;
}

export interface PricingInput<L extends PricingLineInput = PricingLineInput> {
  lines: readonly L[];
  vatRateBps: number;
  coupon: PricingCoupon | null;
}

export interface AmountsMinor {
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  vatMinor: number;
  totalMinor: number;
}

export type PricedLine<L extends PricingLineInput = PricingLineInput> = L & AmountsMinor;

export interface PricedOrder<L extends PricingLineInput = PricingLineInput> {
  lines: PricedLine<L>[];
  totals: AmountsMinor;
}

export class OrderTooLargeError extends Error {
  readonly code = 'ORDER_TOO_LARGE';

  /** `totalMinor` is absent when a single line's subtotal already exceeds the limit. */
  constructor(readonly details: { subtotalMinor: number; totalMinor?: number; maxMinor: number }) {
    super('Order amounts exceed the maximum storable value');
    this.name = 'OrderTooLargeError';
  }
}

function assertInteger(name: string, value: number, min: number, max: number): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], got ${value}`);
  }
}

/** `floor((amountMinor * rateBps + 5000) / 10000)` — half-up rounding for non-negative integers. */
export function roundHalfUpBps(amountMinor: number, rateBps: number): number {
  assertInteger('amountMinor', amountMinor, 0, Number.MAX_SAFE_INTEGER);
  assertInteger('rateBps', rateBps, 0, MAX_RATE_BPS);
  const scaled = amountMinor * rateBps + BPS_DENOMINATOR / 2;
  if (!Number.isSafeInteger(scaled)) {
    throw new RangeError(`amountMinor ${amountMinor} × rateBps ${rateBps} exceeds the safe integer range`);
  }
  return Math.floor(scaled / BPS_DENOMINATOR);
}

/** R-CPN-4: a category coupon matches only lines of that category; uncategorised products never match. */
export function couponAppliesTo(coupon: PricingCoupon, category: ProductCategory | null): boolean {
  return coupon.category === null || coupon.category === category;
}

export function calculateOrderTotals<L extends PricingLineInput>(input: PricingInput<L>): PricedOrder<L> {
  const { coupon, vatRateBps } = input;
  assertInteger('vatRateBps', vatRateBps, 0, MAX_RATE_BPS);
  if (coupon) assertInteger('discountPercentage', coupon.discountPercentage, 1, 100);

  const totals: AmountsMinor = {
    subtotalMinor: 0,
    discountMinor: 0,
    netMinor: 0,
    vatMinor: 0,
    totalMinor: 0,
  };

  const lines = input.lines.map((line): PricedLine<L> => {
    assertInteger('unitPriceMinor', line.unitPriceMinor, 0, MAX_STORED_AMOUNT_MINOR);
    assertInteger('quantity', line.quantity, 1, Number.MAX_SAFE_INTEGER);

    const subtotalMinor = line.unitPriceMinor * line.quantity;
    // Checked before rounding so an oversized line is a 422 ORDER_TOO_LARGE, not an unsafe-integer RangeError.
    if (subtotalMinor > MAX_STORED_AMOUNT_MINOR) {
      throw new OrderTooLargeError({ subtotalMinor, maxMinor: MAX_STORED_AMOUNT_MINOR });
    }
    const discountMinor =
      coupon && couponAppliesTo(coupon, line.category)
        ? roundHalfUpBps(subtotalMinor, coupon.discountPercentage * 100)
        : 0;
    const netMinor = subtotalMinor - discountMinor;
    const vatMinor = roundHalfUpBps(netMinor, vatRateBps);
    const totalMinor = netMinor + vatMinor;

    totals.subtotalMinor += subtotalMinor;
    totals.discountMinor += discountMinor;
    totals.netMinor += netMinor;
    totals.vatMinor += vatMinor;
    totals.totalMinor += totalMinor;

    return { ...line, subtotalMinor, discountMinor, netMinor, vatMinor, totalMinor };
  });

  // R-ORD-5: every stored amount is ≤ the order subtotal or total, so checking those two is sufficient.
  if (totals.subtotalMinor > MAX_STORED_AMOUNT_MINOR || totals.totalMinor > MAX_STORED_AMOUNT_MINOR) {
    throw new OrderTooLargeError({
      subtotalMinor: totals.subtotalMinor,
      totalMinor: totals.totalMinor,
      maxMinor: MAX_STORED_AMOUNT_MINOR,
    });
  }

  return { lines, totals };
}
