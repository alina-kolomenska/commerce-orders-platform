import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SeedCustomers, SeedProducts, findOversellConflicts } from './schema.js';

const readJson = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'));

const coupon = { code: 'ok10', expired: false, discountPercentage: 10, category: null };
const customer = {
  id: 'c1',
  name: 'Test',
  email: ' Test@Example.com ',
  deliveryCountry: 'GB',
  orderCurrency: 'GBP',
  completedOrdersCount: 0,
  abandonedOrdersCount: 0,
  discountCoupons: [coupon],
};
const product = {
  id: 'p1',
  name: 'P',
  shortDescription: 'd',
  inStock: 1,
  allowSellingWhenOutOfStock: false,
  category: null,
  priceList: { gbpMinor: 100 },
};

describe('seed fixtures', () => {
  it('the bundled fixtures are valid', () => {
    expect(() => SeedCustomers.parse(readJson('customers.json'))).not.toThrow();
    expect(() => SeedProducts.parse(readJson('products.json'))).not.toThrow();
  });

  it('[R-CUS-1][R-CPN-2] normalises emails to lower case and coupon codes to upper case', () => {
    const [parsed] = SeedCustomers.parse([customer]);
    expect(parsed?.email).toBe('test@example.com');
    expect(parsed?.discountCoupons[0]?.code).toBe('OK10');
  });

  it('[R-ORD-5] keeps customer counters within the PostgreSQL integer range', () => {
    for (const field of ['completedOrdersCount', 'abandonedOrdersCount'] as const) {
      expect(SeedCustomers.safeParse([{ ...customer, [field]: 2_147_483_647 }]).success).toBe(true);
      expect(SeedCustomers.safeParse([{ ...customer, [field]: 2_147_483_648 }]).success).toBe(false);
    }
  });

  it('[R-CUS-4] only allows GB and IE delivery countries', () => {
    expect(SeedCustomers.safeParse([{ ...customer, deliveryCountry: 'FR' }]).success).toBe(false);
  });

  it('[R-CPN-7] only allows integer discount percentages 1–100', () => {
    for (const discountPercentage of [0, 101, 10.5]) {
      const bad = { ...customer, discountCoupons: [{ ...coupon, discountPercentage }] };
      expect(SeedCustomers.safeParse([bad]).success).toBe(false);
    }
  });

  it('[R-CPN-2][R-CUS-1] rejects duplicate coupon codes per customer and duplicate emails', () => {
    const dupCoupons = { ...customer, discountCoupons: [coupon, { ...coupon, code: 'OK10' }] };
    expect(SeedCustomers.safeParse([dupCoupons]).success).toBe(false);
    expect(SeedCustomers.safeParse([customer, { ...customer, id: 'c2' }]).success).toBe(false);
  });

  it('[R-STK-2] only allows negative stock for products that may be sold out of stock', () => {
    expect(SeedProducts.safeParse([{ ...product, inStock: -2 }]).success).toBe(false);
    expect(
      SeedProducts.safeParse([{ ...product, inStock: -2, allowSellingWhenOutOfStock: true }]).success,
    ).toBe(true);
  });

  it('[R-PRC-4][R-PRD-1] requires integer minor-unit prices and at least one currency', () => {
    expect(SeedProducts.safeParse([{ ...product, priceList: { gbpMinor: 9.99 } }]).success).toBe(false);
    expect(SeedProducts.safeParse([{ ...product, priceList: {} }]).success).toBe(false);
    expect(SeedProducts.safeParse([{ ...product, priceList: { eurMinor: 250 } }]).success).toBe(true);
  });
});

describe('findOversellConflicts', () => {
  it('[R-STK-2] flags fixtures that disallow selling out of stock while live stock is negative', () => {
    const fixtures = SeedProducts.parse([
      { ...product, id: 'backorder_now_blocked', allowSellingWhenOutOfStock: false },
      { ...product, id: 'still_backorder', allowSellingWhenOutOfStock: true },
      { ...product, id: 'positive_stock', allowSellingWhenOutOfStock: false },
      { ...product, id: 'new_product', allowSellingWhenOutOfStock: false },
    ]);
    const liveStock = new Map([
      ['backorder_now_blocked', -3],
      ['still_backorder', -1],
      ['positive_stock', 4],
    ]);
    expect(findOversellConflicts(fixtures, liveStock)).toEqual([
      { productId: 'backorder_now_blocked', inStock: -3 },
    ]);
  });
});
