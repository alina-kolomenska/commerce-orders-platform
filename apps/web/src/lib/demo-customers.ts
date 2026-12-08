import { type Country, type Currency } from '@orders/shared';

export interface DemoCoupon {
  code: string;
  expired?: boolean;
}

/**
 * Quick-select pills for the seeded customers (apps/api/prisma/seed/customers.json). Coupons are shortcuts
 * only: the server still validates every code, and there is no lookup endpoint to read them (spec §1.1).
 */
export const DEMO_CUSTOMERS: readonly {
  name: string;
  email: string;
  country: Country;
  currency: Currency;
  coupons: readonly DemoCoupon[];
}[] = [
  {
    name: 'Alice Turner',
    email: 'alice@example.co.uk',
    country: 'GB',
    currency: 'GBP',
    coupons: [
      { code: 'WELCOME10' },
      { code: 'FURN10' },
      { code: 'ELEC20' },
      { code: 'FREEBIE100' },
      { code: 'SUMMER15', expired: true },
    ],
  },
  { name: 'Ben Clarke', email: 'ben@example.co.uk', country: 'GB', currency: 'GBP', coupons: [] },
  {
    name: 'Siobhán Murphy',
    email: 'siobhan@example.ie',
    country: 'IE',
    currency: 'EUR',
    coupons: [{ code: 'IRL15' }, { code: 'FURN25' }, { code: 'SPRING5', expired: true }],
  },
];

export const demoCoupons = (email: string): readonly DemoCoupon[] =>
  DEMO_CUSTOMERS.find((c) => c.email === email.trim().toLowerCase())?.coupons ?? [];
