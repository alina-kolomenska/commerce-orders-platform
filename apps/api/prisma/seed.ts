// Idempotent: stock, coupon status and customer counters are only set on create, so re-seeding
// never undoes reservations held by existing orders.
import { readFileSync } from 'node:fs';
import { type PrismaClient } from '../src/generated/prisma/client.js';
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { SeedCustomers, SeedProducts, findOversellConflicts } from './seed/schema.js';

const readFixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./seed/${name}`, import.meta.url), 'utf8'));

async function seed(prisma: PrismaClient): Promise<void> {
  const customers = SeedCustomers.parse(readFixture('customers.json'));
  const products = SeedProducts.parse(readFixture('products.json'));

  await prisma.$transaction(async (tx) => {
    for (const { discountCoupons, ...c } of customers) {
      const profile = {
        name: c.name,
        email: c.email,
        deliveryCountry: c.deliveryCountry,
        orderCurrency: c.orderCurrency,
      };
      await tx.customer.upsert({
        where: { id: c.id },
        create: {
          id: c.id,
          ...profile,
          completedOrdersCount: c.completedOrdersCount,
          abandonedOrdersCount: c.abandonedOrdersCount,
        },
        update: profile,
      });
      for (const coupon of discountCoupons) {
        const data = {
          expired: coupon.expired,
          discountPercentage: coupon.discountPercentage,
          category: coupon.category,
        };
        await tx.discountCoupon.upsert({
          where: { customerId_code: { customerId: c.id, code: coupon.code } },
          create: { customerId: c.id, code: coupon.code, ...data },
          update: data,
        });
      }
    }

    // Disabling backorders on negative live stock would violate Product_no_oversell_check; fail clearly instead.
    const live = await tx.product.findMany({
      where: { id: { in: products.map((p) => p.id) } },
      select: { id: true, inStock: true },
    });
    const conflicts = findOversellConflicts(products, new Map(live.map((p) => [p.id, p.inStock])));
    if (conflicts.length > 0) {
      throw new Error(
        `Seed would disable backorders on products with negative live stock: ${JSON.stringify(conflicts)}. ` +
          'Keep allowSellingWhenOutOfStock = true for them until their backorders are restocked or cancelled.',
      );
    }

    for (const p of products) {
      const data = {
        name: p.name,
        shortDescription: p.shortDescription,
        allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
        category: p.category,
        priceGbpMinor: p.priceList.gbpMinor ?? null,
        priceEurMinor: p.priceList.eurMinor ?? null,
      };
      await tx.product.upsert({
        where: { id: p.id },
        create: { id: p.id, inStock: p.inStock, ...data },
        update: data,
      });
    }
  });

  const coupons = customers.reduce((n, c) => n + c.discountCoupons.length, 0);
  console.log(`Seeded ${customers.length} customers, ${coupons} coupons, ${products.length} products.`);
}

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const prisma = createPrismaClient(url);
try {
  await seed(prisma);
} finally {
  await prisma.$disconnect();
}
