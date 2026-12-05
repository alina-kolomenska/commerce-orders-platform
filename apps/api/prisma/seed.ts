import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { loadSeedFixtures, seedData } from './seed/seed-data.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const prisma = createPrismaClient(url);
try {
  const { customers, products } = loadSeedFixtures();
  await prisma.$transaction((tx) => seedData(tx, customers, products));
  const coupons = customers.reduce((n, c) => n + c.discountCoupons.length, 0);
  console.log(`Seeded ${customers.length} customers, ${coupons} coupons, ${products.length} products.`);
} finally {
  await prisma.$disconnect();
}
