import { type Country, type Currency } from '@orders/shared';

/** Quick-select pills for the seeded customers (apps/api/prisma/seed/customers.json). */
export const DEMO_CUSTOMERS: readonly {
  name: string;
  email: string;
  country: Country;
  currency: Currency;
}[] = [
  { name: 'Alice Turner', email: 'alice@example.co.uk', country: 'GB', currency: 'GBP' },
  { name: 'Ben Clarke', email: 'ben@example.co.uk', country: 'GB', currency: 'GBP' },
  { name: 'Siobhán Murphy', email: 'siobhan@example.ie', country: 'IE', currency: 'EUR' },
];
