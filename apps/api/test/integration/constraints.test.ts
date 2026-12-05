import { afterAll, describe, expect, it } from 'vitest';
import { createTestPrisma, tryInRolledBackTransaction } from './test-db.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

const ORDER_ID = '00000000-0000-4000-8000-0000000000a1';
const NOTIFICATION_ID = '00000000-0000-4000-8000-0000000000b1';

/** A valid baseline (customer, coupon, product, order, item, notification) that each case then breaks. */
const FIXTURE = [
  `INSERT INTO "Customer" (id, name, email, "deliveryCountry", "orderCurrency", "updatedAt")
     VALUES ('c_it', 'IT', 'it@example.com', 'GB', 'GBP', now())`,
  `INSERT INTO "DiscountCoupon" (id, "customerId", code, expired, "discountPercentage", "updatedAt")
     VALUES (gen_random_uuid(), 'c_it', 'IT10', false, 10, now())`,
  `INSERT INTO "Product" (id, name, "shortDescription", "inStock", "allowSellingWhenOutOfStock", "priceGbpMinor", "updatedAt")
     VALUES ('p_it', 'P', 'd', 5, false, 500, now())`,
  `INSERT INTO "Order" (id, "customerId", "customerEmail", "idempotencyKey", "requestHash", "deliveryCountry", currency,
       "vatRateBps", "subtotalMinor", "discountMinor", "netMinor", "vatMinor", "totalMinor", "expiresAt", "updatedAt")
     VALUES ('${ORDER_ID}', 'c_it', 'it@example.com', 'k1', 'h', 'GB', 'GBP', 2000, 1000, 0, 1000, 200, 1200,
       now() + interval '10 minutes', now())`,
  `INSERT INTO "OrderItem" (id, "orderId", "productId", "productName", quantity, "unitPriceMinor", "subtotalMinor",
       "discountMinor", "netMinor", "vatMinor", "totalMinor", "updatedAt")
     VALUES (gen_random_uuid(), '${ORDER_ID}', 'p_it', 'P', 2, 500, 1000, 0, 1000, 200, 1200, now())`,
  `INSERT INTO "EmailNotificationLog" (id, "orderId", type, recipient, subject, body, "updatedAt")
     VALUES ('${NOTIFICATION_ID}', '${ORDER_ID}', 'order_confirmation', 'it@example.com', 's', 'b', now())`,
];

/** Applies the fixture plus `statement`; returns the violated constraint, or null if the row was accepted. */
async function violatedConstraint(statement: string): Promise<string | null> {
  const error = await tryInRolledBackTransaction(prisma, async (tx) => {
    for (const sql of [...FIXTURE, statement]) await tx.$executeRawUnsafe(sql);
  });
  if (error && error.code !== '23514')
    throw new Error(`Expected a CHECK violation, got SQLSTATE ${error.code}`);
  return error?.constraint ?? null;
}

describe('database CHECK constraints (spec §6)', () => {
  it('accepts the valid baseline', async () => {
    expect(await violatedConstraint('SELECT 1')).toBeNull();
  });

  it('[R-STK-2][R-STK-4] allows negative stock only for products that may be sold out of stock', async () => {
    expect(await violatedConstraint(`UPDATE "Product" SET "inStock" = -1 WHERE id = 'p_it'`)).toBe(
      'Product_no_oversell_check',
    );
    expect(
      await violatedConstraint(
        `UPDATE "Product" SET "inStock" = -1, "allowSellingWhenOutOfStock" = true WHERE id = 'p_it'`,
      ),
    ).toBeNull();
  });

  it('[R-PRD-1] requires a price in at least one currency', async () => {
    expect(
      await violatedConstraint(
        `UPDATE "Product" SET "priceGbpMinor" = NULL, "priceEurMinor" = NULL WHERE id = 'p_it'`,
      ),
    ).toBe('Product_has_price_check');
    expect(
      await violatedConstraint(
        `UPDATE "Product" SET "priceGbpMinor" = NULL, "priceEurMinor" = 600 WHERE id = 'p_it'`,
      ),
    ).toBeNull();
  });

  it('[R-PRC-4] rejects negative prices', async () => {
    expect(await violatedConstraint(`UPDATE "Product" SET "priceGbpMinor" = -1 WHERE id = 'p_it'`)).toBe(
      'Product_prices_nonnegative_check',
    );
  });

  it('[R-PAY-6] keeps customer counters non-negative', async () => {
    expect(
      await violatedConstraint(`UPDATE "Customer" SET "abandonedOrdersCount" = -1 WHERE id = 'c_it'`),
    ).toBe('Customer_counters_nonnegative_check');
  });

  it('[R-CUS-1] stores customer emails lower-cased', async () => {
    expect(await violatedConstraint(`UPDATE "Customer" SET email = 'IT@Example.com' WHERE id = 'c_it'`)).toBe(
      'Customer_email_lowercase_check',
    );
  });

  it('[R-CPN-2][R-CPN-7] stores coupon codes upper-cased with a 1–100 percentage', async () => {
    expect(
      await violatedConstraint(`UPDATE "DiscountCoupon" SET code = 'it10' WHERE "customerId" = 'c_it'`),
    ).toBe('DiscountCoupon_code_uppercase_check');
    expect(
      await violatedConstraint(
        `UPDATE "DiscountCoupon" SET "discountPercentage" = 101 WHERE "customerId" = 'c_it'`,
      ),
    ).toBe('DiscountCoupon_discountPercentage_check');
    expect(
      await violatedConstraint(
        `UPDATE "DiscountCoupon" SET "discountPercentage" = 100 WHERE "customerId" = 'c_it'`,
      ),
    ).toBeNull();
  });

  it('[R-PRC-3] keeps order net = subtotal − discount and total = net + VAT', async () => {
    expect(await violatedConstraint(`UPDATE "Order" SET "netMinor" = 999 WHERE id = '${ORDER_ID}'`)).toBe(
      'Order_net_check',
    );
    expect(await violatedConstraint(`UPDATE "Order" SET "totalMinor" = 1201 WHERE id = '${ORDER_ID}'`)).toBe(
      'Order_total_check',
    );
    expect(
      await violatedConstraint(
        `UPDATE "Order" SET "vatMinor" = 230, "totalMinor" = 1230, "vatRateBps" = 2300 WHERE id = '${ORDER_ID}'`,
      ),
    ).toBeNull();
  });

  it('[R-PRC-1] bounds the VAT rate to 0–10 000 bps', async () => {
    expect(await violatedConstraint(`UPDATE "Order" SET "vatRateBps" = 10001 WHERE id = '${ORDER_ID}'`)).toBe(
      'Order_vatRateBps_check',
    );
  });

  it('[R-ORD-1] bounds item quantity to 1–100', async () => {
    expect(
      await violatedConstraint(`UPDATE "OrderItem" SET quantity = 101, "subtotalMinor" = 50500, "netMinor" = 50500,
        "totalMinor" = 50700 WHERE "orderId" = '${ORDER_ID}'`),
    ).toBe('OrderItem_quantity_check');
  });

  it('[R-PRC-3] keeps item subtotal = unit price × quantity, net and total consistent', async () => {
    expect(
      await violatedConstraint(
        `UPDATE "OrderItem" SET "subtotalMinor" = 1001, "netMinor" = 1001, "totalMinor" = 1201 WHERE "orderId" = '${ORDER_ID}'`,
      ),
    ).toBe('OrderItem_subtotal_check');
    expect(
      await violatedConstraint(`UPDATE "OrderItem" SET "netMinor" = 999 WHERE "orderId" = '${ORDER_ID}'`),
    ).toBe('OrderItem_net_check');
    expect(
      await violatedConstraint(`UPDATE "OrderItem" SET "totalMinor" = 1199 WHERE "orderId" = '${ORDER_ID}'`),
    ).toBe('OrderItem_total_check');
  });

  it('[R-ORD-5] checks item subtotal without integer overflow (bigint)', async () => {
    expect(
      await violatedConstraint(
        `UPDATE "OrderItem" SET "unitPriceMinor" = 2147483647, quantity = 2, "subtotalMinor" = 1000 WHERE "orderId" = '${ORDER_ID}'`,
      ),
    ).toBe('OrderItem_subtotal_check');
  });

  describe('Order_status_pair_check (spec §5)', () => {
    const setStatus = (payment: string, order: string) =>
      violatedConstraint(
        `UPDATE "Order" SET "paymentStatus" = '${payment}', "orderStatus" = '${order}' WHERE id = '${ORDER_ID}'`,
      );

    it.each([
      ['pending', 'pending'],
      ['failed', 'pending'],
      ['paid', 'confirmed'],
      ['expired', 'cancelled'],
      ['refunded', 'refunded'],
    ])('accepts %s ↔ %s', async (payment, order) => {
      expect(await setStatus(payment, order)).toBeNull();
    });

    it.each([
      ['paid', 'pending'],
      ['pending', 'confirmed'],
      ['expired', 'pending'],
      ['refunded', 'confirmed'],
      ['failed', 'cancelled'],
    ])('rejects %s ↔ %s', async (payment, order) => {
      expect(await setStatus(payment, order)).toBe('Order_status_pair_check');
    });
  });

  it('(spec §7) sets sentAt exactly when a notification is sent', async () => {
    const id = NOTIFICATION_ID;
    expect(
      await violatedConstraint(`UPDATE "EmailNotificationLog" SET status = 'sent' WHERE id = '${id}'`),
    ).toBe('EmailNotificationLog_sentAt_check');
    expect(
      await violatedConstraint(
        `UPDATE "EmailNotificationLog" SET status = 'sent', "sentAt" = now() WHERE id = '${id}'`,
      ),
    ).toBeNull();
    expect(
      await violatedConstraint(`UPDATE "EmailNotificationLog" SET "attemptCount" = -1 WHERE id = '${id}'`),
    ).toBe('EmailNotificationLog_attemptCount_check');
  });
});
