import { randomUUID } from 'node:crypto';
import { ErrorResponse, ListOrdersResponse, Order } from '@orders/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanupFixtures, createFixture } from './fixtures.js';
import { createTestPrisma } from './test-db.js';
import { startTestApp, type TestApp, type TestResponse } from './test-app.js';

const prisma = createTestPrisma();
let api: TestApp;
let fx: Awaited<ReturnType<typeof createFixture>>;

beforeAll(async () => {
  api = await startTestApp();
});
beforeEach(async () => {
  fx = await createFixture(prisma);
});
afterAll(async () => {
  await api?.close();
  await cleanupFixtures(prisma);
  await prisma.$disconnect();
});

const errorCode = (res: TestResponse) => ErrorResponse.parse(res.body).error.code;

async function placeOrder(email: string, productId: string, quantity = 1): Promise<Order> {
  const res = await api.request(
    'POST',
    '/api/orders',
    { email, items: [{ productId, quantity }] },
    { 'idempotency-key': randomUUID() },
  );
  expect(res.status).toBe(201);
  return Order.parse(res.body);
}

describe('GET /api/orders/:id', () => {
  it('[R-MGT-2] returns the full order with lines, attempts, notifications and allowedActions', async () => {
    const placed = await placeOrder(fx.gbEmail, fx.ids.chair, 2);
    const res = await api.request('GET', `/api/orders/${placed.id}`);
    expect(res.status).toBe(200);
    const order = Order.parse(res.body);
    expect(order).toMatchObject({
      id: placed.id,
      orderStatus: 'pending',
      paymentStatus: 'pending',
      allowedActions: ['pay'],
      paymentAttempts: [],
      notifications: [],
      totalMinor: placed.totalMinor,
    });
    expect(order.lines).toHaveLength(1);
  });

  it('[R-MGT-2] lists payment attempts in a deterministic order when timestamps tie', async () => {
    const placed = await placeOrder(fx.gbEmail, fx.ids.chair);
    const createdAt = new Date('2026-12-05T12:00:00.000Z');
    const ids = ['ffffffff-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000000'];
    for (const id of ids) {
      await prisma.paymentAttempt.create({ data: { id, orderId: placed.id, outcome: 'failed', createdAt } });
    }

    const order = Order.parse((await api.request('GET', `/api/orders/${placed.id}`)).body);
    expect(order.paymentAttempts.map((a) => a.id)).toEqual([...ids].sort());
  });

  it('returns 404 ORDER_NOT_FOUND for an unknown id', async () => {
    const res = await api.request('GET', `/api/orders/${randomUUID()}`);
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe('ORDER_NOT_FOUND');
  });

  it('returns 400 VALIDATION_ERROR for a malformed id', async () => {
    const res = await api.request('GET', '/api/orders/not-a-uuid');
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });
});

describe('GET /api/orders', () => {
  it('[R-MGT-1] lists newest first, filtered by email, with cursor pagination', async () => {
    const first = await placeOrder(fx.gbEmail, fx.ids.chair);
    const second = await placeOrder(fx.gbEmail, fx.ids.kettle, 2);
    const third = await placeOrder(fx.gbEmail, fx.ids.chair, 3);
    await placeOrder(fx.ieEmail, fx.ids.lock);

    const page1 = await api.request('GET', `/api/orders?email=${encodeURIComponent(fx.gbEmail)}&limit=2`);
    expect(page1.status).toBe(200);
    const p1 = ListOrdersResponse.parse(page1.body);
    expect(p1.items.map((o) => o.id)).toEqual([third.id, second.id]);
    expect(p1.items[0]).toMatchObject({
      customerEmail: fx.gbEmail,
      currency: 'GBP',
      totalMinor: third.totalMinor,
      orderStatus: 'pending',
      paymentStatus: 'pending',
      itemCount: 1,
    });
    expect(p1.nextCursor).not.toBeNull();

    const page2 = await api.request(
      'GET',
      `/api/orders?email=${encodeURIComponent(fx.gbEmail)}&limit=2&cursor=${p1.nextCursor}`,
    );
    const p2 = ListOrdersResponse.parse(page2.body);
    expect(p2.items.map((o) => o.id)).toEqual([first.id]);
    expect(p2.nextCursor).toBeNull();
  });

  it('[R-MGT-1] filters by payment status', async () => {
    const order = await placeOrder(fx.gbEmail, fx.ids.chair);
    await prisma.order.update({ where: { id: order.id }, data: { paymentStatus: 'failed' } });
    await placeOrder(fx.gbEmail, fx.ids.kettle);

    const res = await api.request(
      'GET',
      `/api/orders?email=${encodeURIComponent(fx.gbEmail)}&paymentStatus=failed`,
    );
    expect(ListOrdersResponse.parse(res.body).items.map((o) => o.id)).toEqual([order.id]);
  });

  it('[R-MGT-1] filters by any part of the email, case-insensitively', async () => {
    const gb = await placeOrder(fx.gbEmail, fx.ids.chair);
    await placeOrder(fx.ieEmail, fx.ids.lock);
    // "GB-<suffix>" (the GB and IE fixture emails share the suffix), upper-cased and padded.
    const part = fx.gbEmail.slice(0, 11).toUpperCase();

    const res = await api.request('GET', `/api/orders?email=${encodeURIComponent(` ${part} `)}`);
    expect(res.status).toBe(200);
    expect(ListOrdersResponse.parse(res.body).items.map((o) => o.id)).toEqual([gb.id]);
  });

  it('[R-MGT-1] treats percent, underscore and backslash in the email filter literally', async () => {
    await placeOrder(fx.gbEmail, fx.ids.chair);
    // "gb_<suffix>" would match "gb-<suffix>" if _ were a single-character wildcard.
    const underscore = `gb_${fx.gbEmail.slice(3, 11)}`;
    for (const filter of ['%', underscore, '\\']) {
      const res = await api.request('GET', `/api/orders?email=${encodeURIComponent(filter)}`);
      expect(res.status, filter).toBe(200);
      expect(ListOrdersResponse.parse(res.body).items, filter).toEqual([]);
    }
  });

  it('[R-MGT-1] finds an email that really contains percent, underscore and backslash', async () => {
    const order = await placeOrder(fx.gbEmail, fx.ids.chair);
    // Only the order's email snapshot is searched; give it the special characters directly.
    const suffix = fx.gbEmail.slice(3, 11);
    await prisma.order.update({
      where: { id: order.id },
      data: { customerEmail: `a%b_c\\d-${suffix}@example.co.uk` },
    });

    const res = await api.request('GET', `/api/orders?email=${encodeURIComponent(`%b_c\\d-${suffix}`)}`);
    expect(ListOrdersResponse.parse(res.body).items.map((o) => o.id)).toEqual([order.id]);
  });

  it('[R-MGT-1] rejects a malformed cursor, status or limit with 400 VALIDATION_ERROR', async () => {
    for (const query of ['cursor=garbage', 'paymentStatus=unknown', 'limit=0', 'limit=101']) {
      const res = await api.request('GET', `/api/orders?${query}`);
      expect(res.status, query).toBe(400);
      expect(errorCode(res)).toBe('VALIDATION_ERROR');
    }
  });
});
