import { randomUUID } from 'node:crypto';
import { Order } from '@orders/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanupFixtures, createFixture } from './fixtures.js';
import { createTestPrisma } from './test-db.js';
import { startTestApp, testConfig, type TestApp } from './test-app.js';

const prisma = createTestPrisma();
let api: TestApp;

beforeAll(async () => {
  // Nothing listens on port 1, so every Redis command fails.
  api = await startTestApp(testConfig({ REDIS_URL: 'redis://127.0.0.1:1' }));
});
afterAll(async () => {
  await api?.close();
  await cleanupFixtures(prisma);
  await prisma.$disconnect();
});

describe('Redis unavailable (AGENTS.md invariant 3)', () => {
  it('[R-PAY-3] still creates the order (the reconcile sweep expires it later) instead of hanging', async () => {
    const fx = await createFixture(prisma);
    const res = await api.request(
      'POST',
      '/api/orders',
      { email: fx.gbEmail, items: [{ productId: fx.ids.chair, quantity: 1 }] },
      { 'idempotency-key': randomUUID() },
    );
    expect(res.status).toBe(201);
    expect(Order.parse(res.body).paymentStatus).toBe('pending');
  }, 10_000);

  it('GET /api/health/ready reports 503 with redis down', async () => {
    const res = await api.request('GET', '/api/health/ready');
    expect(res).toEqual({
      status: 503,
      body: { status: 'unavailable', checks: { database: 'up', redis: 'down' } },
    });
  }, 10_000);
});
