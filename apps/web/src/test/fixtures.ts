import { type Order, type OrderQuote, type Product } from '@orders/shared';

export const products: Product[] = [
  {
    id: 'prod_chair',
    name: 'Ergonomic Office Chair',
    shortDescription: 'Adjustable mesh chair.',
    inStock: 25,
    allowSellingWhenOutOfStock: false,
    category: 'furniture',
    priceList: { gbpMinor: 4999, eurMinor: 5899 },
    priceMinor: 4999,
  },
  {
    id: 'prod_headphones',
    name: 'Wireless Headphones',
    shortDescription: 'Noise-cancelling.',
    inStock: 3,
    allowSellingWhenOutOfStock: false,
    category: 'electronics',
    priceList: { gbpMinor: 12999, eurMinor: 14999 },
    priceMinor: 12999,
  },
  {
    id: 'prod_bike_lock',
    name: 'Bike Lock',
    shortDescription: 'EUR only.',
    inStock: 15,
    allowSellingWhenOutOfStock: false,
    category: null,
    priceList: { gbpMinor: null, eurMinor: 1050 },
    priceMinor: null,
  },
];

/** Spec §4 worked example (GB, 10% furniture coupon). */
export const quote: OrderQuote = {
  currency: 'GBP',
  deliveryCountry: 'GB',
  vatRateBps: 2000,
  coupon: { code: 'FURN10', discountPercentage: 10, category: 'furniture' },
  subtotalMinor: 22997,
  discountMinor: 1000,
  netMinor: 21997,
  vatMinor: 4400,
  totalMinor: 26397,
  lines: [
    {
      productId: 'prod_chair',
      productName: 'Ergonomic Office Chair',
      category: 'furniture',
      quantity: 2,
      unitPriceMinor: 4999,
      subtotalMinor: 9998,
      discountMinor: 1000,
      netMinor: 8998,
      vatMinor: 1800,
      totalMinor: 10798,
    },
    {
      productId: 'prod_headphones',
      productName: 'Wireless Headphones',
      category: 'electronics',
      quantity: 1,
      unitPriceMinor: 12999,
      subtotalMinor: 12999,
      discountMinor: 0,
      netMinor: 12999,
      vatMinor: 2600,
      totalMinor: 15599,
    },
  ],
};

export const order: Order = {
  ...quote,
  id: '6f1c2a4e-1b2c-4d3e-8f90-123456789abc',
  customer: { id: 'cust_gb_alice', name: 'Alice Turner', email: 'alice@example.co.uk' },
  orderStatus: 'pending',
  paymentStatus: 'pending',
  expiresAt: '2026-12-05T12:10:00.000Z',
  createdAt: '2026-12-05T12:00:00.000Z',
  paidAt: null,
  expiredAt: null,
  refundedAt: null,
  allowedActions: ['pay'],
  paymentAttempts: [],
  notifications: [],
};
