import { afterAll, describe, expect, it } from 'vitest';
import { createTestPrisma, inRolledBackTransaction, pgError, type PgError } from './test-db.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

type Tx = Parameters<Parameters<typeof inRolledBackTransaction>[1]>[0];

async function insertCustomerAndCoupon(tx: Tx): Promise<void> {
  await tx.$executeRaw`INSERT INTO "Customer" (id, name, email, "deliveryCountry", "orderCurrency", "updatedAt")
    VALUES ('it_cust', 'IT', 'it@example.com', 'GB', 'GBP', now())`;
  await tx.$executeRaw`INSERT INTO "DiscountCoupon" (id, "customerId", code, expired, "discountPercentage", category, "updatedAt")
    VALUES (${COUPON_ID}, 'it_cust', 'IT10', false, 10, 'furniture', now())`;
}

async function insertOrder(tx: Tx, coupon: CouponSnapshot, discountMinor: number): Promise<void> {
  const net = 1000 - discountMinor;
  await tx.$executeRawUnsafe(
    `INSERT INTO "Order" (id, "customerId", "customerEmail", "idempotencyKey", "requestHash", "deliveryCountry",
       currency, "vatRateBps", "couponId", "couponCode", "discountPercentage", "couponCategory",
       "subtotalMinor", "discountMinor", "netMinor", "vatMinor", "totalMinor", "expiresAt", "updatedAt")
     VALUES (gen_random_uuid(), 'it_cust', 'it@example.com', gen_random_uuid()::text, 'h', 'GB', 'GBP', 2000,
       $1, $2, $3, $4::"ProductCategory", 1000, $5, $6, 0, $6, now() + interval '10 minutes', now())`,
    coupon.id,
    coupon.code,
    coupon.pct,
    coupon.category,
    discountMinor,
    net,
  );
}

type CouponSnapshot = { id: string | null; code: string | null; pct: number | null; category: string | null };

const COUPON_ID = '00000000-0000-4000-8000-000000000001';
const NO_COUPON: CouponSnapshot = { id: null, code: null, pct: null, category: null };
const FURNITURE_COUPON: CouponSnapshot = { id: COUPON_ID, code: 'IT10', pct: 10, category: 'furniture' };

/** Inserts a customer, coupon and order in a rolled-back transaction; returns the Postgres error, if any. */
async function tryInsertOrder(coupon: CouponSnapshot, discountMinor: number): Promise<PgError | null> {
  try {
    await inRolledBackTransaction(prisma, async (tx) => {
      await insertCustomerAndCoupon(tx);
      await insertOrder(tx, coupon, discountMinor);
    });
    return null;
  } catch (error) {
    const pg = pgError(error);
    if (!pg) throw error;
    return pg;
  }
}

const snapshotViolation = { code: '23514', constraint: 'Order_coupon_snapshot_check' };

describe('database schema (spec §6)', () => {
  it('[R-PAY-3] stores every timestamp as timestamptz(3) so expiry compares correctly with now()', async () => {
    const columns = await prisma.$queryRaw<
      { table_name: string; column_name: string; data_type: string; datetime_precision: number }[]
    >`
      SELECT table_name, column_name, data_type, datetime_precision FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type LIKE 'timestamp%' AND table_name <> '_prisma_migrations'`;
    expect(columns.length).toBeGreaterThanOrEqual(20);
    expect(
      columns.filter((c) => c.data_type !== 'timestamp with time zone' || c.datetime_precision !== 3),
    ).toEqual([]);
  });

  it('[R-PAY-3] expiresAt computed from now() is unaffected by the session time zone', async () => {
    await inRolledBackTransaction(prisma, async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'America/New_York'`;
      await insertCustomerAndCoupon(tx);
      await insertOrder(tx, NO_COUPON, 0);
      await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
      const [row] = await tx.$queryRaw<{ minutes: number }[]>`
        SELECT round(extract(epoch FROM ("expiresAt" - now())) / 60)::int AS minutes
        FROM "Order" WHERE "customerId" = 'it_cust'`;
      expect(row?.minutes).toBe(10);
    });
  });

  it('[R-ORD-4] snapshots the coupon category on the order', async () => {
    await inRolledBackTransaction(prisma, async (tx) => {
      await insertCustomerAndCoupon(tx);
      await insertOrder(tx, FURNITURE_COUPON, 100);
      const [row] = await tx.$queryRaw<{ couponCategory: string | null }[]>`
        SELECT "couponCategory"::text FROM "Order" WHERE "customerId" = 'it_cust'`;
      expect(row?.couponCategory).toBe('furniture');
    });
  });

  describe('[R-ORD-4] Order_coupon_snapshot_check', () => {
    it('accepts an order without a coupon and no discount', async () => {
      expect(await tryInsertOrder(NO_COUPON, 0)).toBeNull();
    });

    it('accepts an all-products coupon (null category snapshot)', async () => {
      expect(await tryInsertOrder({ ...FURNITURE_COUPON, category: null }, 100)).toBeNull();
    });

    it('accepts a coupon whose discount rounds to 0', async () => {
      expect(await tryInsertOrder(FURNITURE_COUPON, 0)).toBeNull();
    });

    it('rejects a coupon category snapshot without a coupon', async () => {
      expect(await tryInsertOrder({ ...NO_COUPON, category: 'furniture' }, 0)).toEqual(snapshotViolation);
    });

    it('rejects a discount without a coupon', async () => {
      expect(await tryInsertOrder(NO_COUPON, 100)).toEqual(snapshotViolation);
    });

    it('rejects a coupon id without its code or percentage snapshot', async () => {
      expect(await tryInsertOrder({ ...FURNITURE_COUPON, code: null }, 100)).toEqual(snapshotViolation);
      expect(await tryInsertOrder({ ...FURNITURE_COUPON, pct: null }, 100)).toEqual(snapshotViolation);
    });
  });
});
