import { ErrorResponse, Product } from '@orders/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanupFixtures, createFixture } from './fixtures.js';
import { createTestPrisma } from './test-db.js';
import { startTestApp, type TestApp } from './test-app.js';

const prisma = createTestPrisma();
let api: TestApp;
let fx: Awaited<ReturnType<typeof createFixture>>;

beforeAll(async () => {
  api = await startTestApp();
  fx = await createFixture(prisma);
});
afterAll(async () => {
  await api?.close();
  await cleanupFixtures(prisma);
  await prisma.$disconnect();
});

describe('health', () => {
  it('GET /api/health/ready reports Postgres and Redis as up', async () => {
    const res = await api.request('GET', '/api/health/ready');
    expect(res).toEqual({ status: 200, body: { status: 'ok', checks: { database: 'up', redis: 'up' } } });
  });
});

describe('GET /api/products', () => {
  it('[R-CUR-2] returns prices in the requested currency, null when not sold in it', async () => {
    const res = await api.request('GET', '/api/products?currency=GBP');
    expect(res.status).toBe(200);
    const products = Product.array().parse(res.body);
    const byId = new Map(products.map((p) => [p.id, p]));
    expect(byId.get(fx.ids.chair)).toMatchObject({
      priceMinor: 4999,
      priceList: { gbpMinor: 4999, eurMinor: 5899 },
      inStock: 25,
      category: 'furniture',
    });
    expect(byId.get(fx.ids.lock)).toMatchObject({
      priceMinor: null,
      priceList: { gbpMinor: null, eurMinor: 1050 },
    });
  });

  it('rejects an unsupported currency with 400 VALIDATION_ERROR', async () => {
    const res = await api.request('GET', '/api/products?currency=USD');
    expect(res.status).toBe(400);
    expect(ErrorResponse.parse(res.body).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('error envelope (spec §9)', () => {
  it('unknown route → 404 ROUTE_NOT_FOUND', async () => {
    const res = await api.request('GET', '/api/nope');
    expect(res.status).toBe(404);
    expect(ErrorResponse.parse(res.body).error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('malformed JSON body → 400 VALIDATION_ERROR', async () => {
    const res = await api.request('POST', '/api/orders/preview', '{"email":');
    expect(res.status).toBe(400);
    expect(ErrorResponse.parse(res.body).error.code).toBe('VALIDATION_ERROR');
  });
});
