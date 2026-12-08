import { describe, expect, it } from 'vitest';
// ?raw keeps the API's seed file out of this TypeScript project; only the test reads it.
import seedJson from '../../../api/prisma/seed/customers.json?raw';
import { DEMO_CUSTOMERS } from './demo-customers.js';

interface SeedCustomer {
  name: string;
  email: string;
  deliveryCountry: string;
  orderCurrency: string;
  discountCoupons: { code: string; expired: boolean }[];
}

const seed = JSON.parse(seedJson) as SeedCustomer[];

describe('DEMO_CUSTOMERS', () => {
  it('matches the seeded customers and their coupons, so the pills cannot drift from the seed', () => {
    const fromSeed = seed.map((c) => ({
      name: c.name,
      email: c.email,
      country: c.deliveryCountry,
      currency: c.orderCurrency,
      coupons: c.discountCoupons.map(({ code, expired }) => ({ code, expired })),
    }));
    const fromDemo = DEMO_CUSTOMERS.map((c) => ({
      ...c,
      coupons: c.coupons.map(({ code, expired = false }) => ({ code, expired })),
    }));
    expect(fromDemo).toEqual(fromSeed);
  });
});
