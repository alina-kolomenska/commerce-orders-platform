import { describe, expect, it } from 'vitest';
import { ErrorResponse } from './errors.js';
import { CreateOrderRequest, ListOrdersQuery, Order } from './orders.js';

const validItem = { productId: 'prod_chair', quantity: 1 };

describe('CreateOrderRequest', () => {
  it('[R-CUS-1] trims and lower-cases the email', () => {
    const parsed = CreateOrderRequest.parse({ email: '  Alice@Example.CO.UK ', items: [validItem] });
    expect(parsed.email).toBe('alice@example.co.uk');
  });

  it('[R-CUS-1] requires a valid email', () => {
    expect(CreateOrderRequest.safeParse({ items: [validItem] }).success).toBe(false);
    expect(CreateOrderRequest.safeParse({ email: 'not-an-email', items: [validItem] }).success).toBe(false);
  });

  it('[R-CPN-2] trims and upper-cases the coupon code', () => {
    const parsed = CreateOrderRequest.parse({ email: 'a@b.co', items: [validItem], couponCode: ' furn10 ' });
    expect(parsed.couponCode).toBe('FURN10');
  });

  it('[R-ORD-1] accepts 1–50 lines with integer quantities 1–100', () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ productId: `p${i}`, quantity: 100 }));
    expect(CreateOrderRequest.safeParse({ email: 'a@b.co', items: fifty }).success).toBe(true);
  });

  it('[R-ORD-1] rejects empty, oversized or out-of-range lines', () => {
    const fiftyOne = Array.from({ length: 51 }, (_, i) => ({ productId: `p${i}`, quantity: 1 }));
    for (const items of [
      [],
      fiftyOne,
      [{ productId: 'p', quantity: 0 }],
      [{ productId: 'p', quantity: 101 }],
      [{ productId: 'p', quantity: 1.5 }],
      [{ productId: '', quantity: 1 }],
    ]) {
      expect(CreateOrderRequest.safeParse({ email: 'a@b.co', items }).success).toBe(false);
    }
  });

  it('[R-ORD-2] rejects duplicate productIds', () => {
    const result = CreateOrderRequest.safeParse({ email: 'a@b.co', items: [validItem, validItem] });
    expect(result.success).toBe(false);
  });

  it('[R-PRC-5] strips any client-sent prices or totals', () => {
    const parsed = CreateOrderRequest.parse({
      email: 'a@b.co',
      items: [{ ...validItem, unitPriceMinor: 1 }],
      totalMinor: 1,
    });
    expect(parsed).toEqual({ email: 'a@b.co', items: [validItem] });
  });
});

describe('Order', () => {
  it('[R-PRC-4] rejects fractional money amounts', () => {
    const result = Order.shape.totalMinor.safeParse(10.5);
    expect(result.success).toBe(false);
  });
});

describe('ListOrdersQuery (R-MGT-1)', () => {
  it('[R-MGT-1] accepts part of an email, trimmed and lower-cased', () => {
    expect(ListOrdersQuery.parse({ email: '  ALI ' }).email).toBe('ali');
  });

  it('[R-MGT-1] rejects an empty or over-long email filter', () => {
    expect(ListOrdersQuery.safeParse({ email: '   ' }).success).toBe(false);
    expect(ListOrdersQuery.safeParse({ email: 'a'.repeat(255) }).success).toBe(false);
  });
});

describe('ErrorResponse', () => {
  it('parses the error envelope', () => {
    expect(ErrorResponse.parse({ error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' } })).toEqual({
      error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' },
    });
  });
});
