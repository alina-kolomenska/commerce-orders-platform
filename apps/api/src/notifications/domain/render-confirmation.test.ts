import { describe, expect, it } from 'vitest';
import { formatBps, formatMinorText, renderOrderConfirmation } from './render-confirmation.js';

describe('formatMinorText', () => {
  it('[R-PRC-4] formats integer minor units with string arithmetic only', () => {
    expect(formatMinorText(0, 'GBP')).toBe('£0.00');
    expect(formatMinorText(5, 'GBP')).toBe('£0.05');
    expect(formatMinorText(26397, 'GBP')).toBe('£263.97');
    expect(formatMinorText(5899, 'EUR')).toBe('€58.99');
    expect(formatMinorText(2_147_483_647, 'EUR')).toBe('€21,474,836.47');
  });

  it('rejects non-integer or negative amounts', () => {
    expect(() => formatMinorText(1.5, 'GBP')).toThrow();
    expect(() => formatMinorText(-1, 'GBP')).toThrow();
  });
});

describe('formatBps', () => {
  it('formats basis points as a percentage', () => {
    expect(formatBps(2000)).toBe('20%');
    expect(formatBps(2300)).toBe('23%');
    expect(formatBps(1250)).toBe('12.5%');
    expect(formatBps(5)).toBe('0.05%');
  });
});

describe('renderOrderConfirmation', () => {
  const order = {
    id: '6f1c2c4e-0000-4000-8000-000000000001',
    customerName: 'Siobhán Murphy',
    currency: 'GBP' as const,
    deliveryCountry: 'GB' as const,
    vatRateBps: 2000,
    couponCode: 'FURN10',
    discountPercentage: 10,
    subtotalMinor: 22997,
    discountMinor: 1000,
    netMinor: 21997,
    vatMinor: 4400,
    totalMinor: 26397,
    lines: [
      { productName: 'Chair', quantity: 2, unitPriceMinor: 4999, totalMinor: 10798 },
      { productName: 'Headphones', quantity: 1, unitPriceMinor: 12999, totalMinor: 15599 },
    ],
  };

  it('[R-EML-1] includes lines, quantities, unit prices, discount, VAT, total and currency', () => {
    const { subject, body } = renderOrderConfirmation(order);
    expect(subject).toBe('Order confirmed: 6f1c2c4e');
    expect(body).toContain('Hi Siobhán Murphy,');
    expect(body).toContain(order.id);
    expect(body).toContain('2 × Chair @ £49.99 = £107.98');
    expect(body).toContain('1 × Headphones @ £129.99 = £155.99');
    expect(body).toContain('Subtotal (excl. VAT): £229.97');
    expect(body).toContain('Discount (FURN10, 10%): -£10.00');
    expect(body).toContain('Net: £219.97');
    expect(body).toContain('VAT (20%, GB): £44.00');
    expect(body).toContain('Total paid (GBP): £263.97');
  });

  it('[R-EML-1] omits the discount line when no coupon was used', () => {
    const { body } = renderOrderConfirmation({
      ...order,
      couponCode: null,
      discountPercentage: null,
      discountMinor: 0,
    });
    expect(body).not.toContain('Discount');
  });
});
