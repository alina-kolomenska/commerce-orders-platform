import { randomUUID } from 'node:crypto';
import { type PrismaClient } from '../../src/generated/prisma/client.js';

/**
 * Fresh, uniquely named customers, coupons and products per call, so test files and concurrent tests
 * never share rows (the seeded catalogue is left alone).
 */
const createdSuffixes: string[] = [];

export async function createFixture(prisma: PrismaClient) {
  const s = randomUUID().slice(0, 8);
  createdSuffixes.push(s);
  const ids = {
    gb: `it_gb_${s}`,
    ie: `it_ie_${s}`,
    chair: `it_${s}_a_chair`,
    headphones: `it_${s}_b_headphones`,
    desk: `it_${s}_c_desk`,
    kettle: `it_${s}_d_kettle`,
    lock: `it_${s}_e_lock`,
    lamp: `it_${s}_f_lamp`,
  };
  const gbEmail = `gb-${s}@example.co.uk`;
  const ieEmail = `ie-${s}@example.ie`;

  await prisma.customer.create({
    data: {
      id: ids.gb,
      name: 'GB Tester',
      email: gbEmail,
      deliveryCountry: 'GB',
      orderCurrency: 'GBP',
      coupons: {
        create: [
          { code: 'FURN10', expired: false, discountPercentage: 10, category: 'furniture' },
          { code: 'ALL20', expired: false, discountPercentage: 20, category: null },
          { code: 'FREE100', expired: false, discountPercentage: 100, category: null },
          { code: 'OLD15', expired: true, discountPercentage: 15, category: null },
          { code: 'USED10', expired: false, discountPercentage: 10, category: null, status: 'reserved' },
        ],
      },
    },
  });
  await prisma.customer.create({
    data: {
      id: ids.ie,
      name: 'IE Tester',
      email: ieEmail,
      deliveryCountry: 'IE',
      orderCurrency: 'EUR',
      coupons: { create: [{ code: 'IRL15', expired: false, discountPercentage: 15, category: null }] },
    },
  });
  await prisma.product.createMany({
    data: [
      {
        id: ids.chair,
        name: 'Chair',
        shortDescription: 'd',
        inStock: 25,
        allowSellingWhenOutOfStock: false,
        category: 'furniture',
        priceGbpMinor: 4999,
        priceEurMinor: 5899,
      },
      {
        id: ids.headphones,
        name: 'Headphones',
        shortDescription: 'd',
        inStock: 3,
        allowSellingWhenOutOfStock: false,
        category: 'electronics',
        priceGbpMinor: 12999,
        priceEurMinor: 14999,
      },
      {
        id: ids.desk,
        name: 'Desk',
        shortDescription: 'd',
        inStock: 0,
        allowSellingWhenOutOfStock: true,
        category: 'furniture',
        priceGbpMinor: 34999,
        priceEurMinor: 39999,
      },
      {
        id: ids.kettle,
        name: 'Kettle',
        shortDescription: 'd',
        inStock: 40,
        allowSellingWhenOutOfStock: false,
        category: 'electronics',
        priceGbpMinor: 3999,
      },
      {
        id: ids.lock,
        name: 'Lock',
        shortDescription: 'd',
        inStock: 15,
        allowSellingWhenOutOfStock: false,
        category: null,
        priceEurMinor: 1050,
      },
      {
        id: ids.lamp,
        name: 'Lamp',
        shortDescription: 'd',
        inStock: 0,
        allowSellingWhenOutOfStock: false,
        category: 'furniture',
        priceGbpMinor: 2499,
        priceEurMinor: 2899,
      },
    ],
  });

  return {
    ids,
    gbEmail,
    ieEmail,
    stock: async (productId: string) =>
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).inStock,
    couponStatus: async (customerId: string, code: string) =>
      (await prisma.discountCoupon.findUniqueOrThrow({ where: { customerId_code: { customerId, code } } }))
        .status,
    orderCount: () => prisma.order.count({ where: { customerId: { in: [ids.gb, ids.ie] } } }),
    counters: async (customerId: string) => {
      const c = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      return { completed: c.completedOrdersCount, abandoned: c.abandonedOrdersCount };
    },
    /** Moves expiresAt into the past (DB time), as if the TTL elapsed before the expiry job ran. */
    makeOverdue: (orderId: string) =>
      prisma.$executeRaw`UPDATE "Order" SET "expiresAt" = now() - interval '1 second' WHERE id = ${orderId}`,
  };
}

/** Deletes the rows created by this test file's createFixture calls (other files may run in parallel). */
export async function cleanupFixtures(prisma: PrismaClient): Promise<void> {
  for (const s of createdSuffixes.splice(0)) {
    const customerIds = [`it_gb_${s}`, `it_ie_${s}`];
    const orders = { customerId: { in: customerIds } };
    await prisma.orderItem.deleteMany({ where: { order: orders } });
    await prisma.paymentAttempt.deleteMany({ where: { order: orders } });
    await prisma.emailNotificationLog.deleteMany({ where: { order: orders } });
    await prisma.order.deleteMany({ where: orders });
    await prisma.discountCoupon.deleteMany({ where: orders });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.product.deleteMany({ where: { id: { startsWith: `it_${s}_` } } });
  }
}
