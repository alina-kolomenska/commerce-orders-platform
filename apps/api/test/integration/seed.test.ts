import { describe, expect, it } from 'vitest';
import { loadSeedFixtures, seedData } from '../../prisma/seed/seed-data.js';
import { createTestPrisma, inRolledBackTransaction } from './test-db.js';
import { afterAll } from 'vitest';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

describe('seed (spec §2)', () => {
  it('is idempotent: seeding twice keeps one row per fixture and never undoes live reservations', async () => {
    const { customers, products } = loadSeedFixtures();
    await inRolledBackTransaction(prisma, async (tx) => {
      await seedData(tx, customers, products);
      const counts = async () => [
        await tx.customer.count({ where: { id: { in: customers.map((c) => c.id) } } }),
        await tx.discountCoupon.count({ where: { customerId: { in: customers.map((c) => c.id) } } }),
        await tx.product.count({ where: { id: { in: products.map((p) => p.id) } } }),
      ];
      const first = await counts();

      // Simulate live activity the second seed must not overwrite.
      await tx.product.update({ where: { id: 'prod_headphones' }, data: { inStock: 1 } });
      await tx.discountCoupon.updateMany({ where: { code: 'WELCOME10' }, data: { status: 'reserved' } });
      await tx.customer.update({ where: { id: 'cust_gb_alice' }, data: { completedOrdersCount: 7 } });

      await seedData(tx, customers, products);

      expect(await counts()).toEqual(first);
      expect(first).toEqual([3, 8, 8]);
      expect((await tx.product.findUniqueOrThrow({ where: { id: 'prod_headphones' } })).inStock).toBe(1);
      expect(
        (
          await tx.discountCoupon.findFirstOrThrow({
            where: { customerId: 'cust_gb_alice', code: 'WELCOME10' },
          })
        ).status,
      ).toBe('reserved');
      expect(
        (await tx.customer.findUniqueOrThrow({ where: { id: 'cust_gb_alice' } })).completedOrdersCount,
      ).toBe(7);
    });
  });
});
