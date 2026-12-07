import { randomUUID } from 'node:crypto';
import { ErrorResponse, Order } from '@orders/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OrderTransitionsService } from '../../src/orders/order-transitions.service.js';
import { cleanupFixtures, createFixture } from './fixtures.js';
import { createTestPrisma } from './test-db.js';
import { startTestApp, type TestApp, type TestResponse } from './test-app.js';

// Races against real Postgres (spec §8): each test fires conflicting requests at once with Promise.all.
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
const create = (body: unknown) =>
  api.request('POST', '/api/orders', body, { 'idempotency-key': randomUUID() });
const pay = (orderId: string) =>
  api.request('POST', `/api/orders/${orderId}/payments`, { outcome: 'succeeded' });
const refund = (orderId: string) => api.request('POST', `/api/orders/${orderId}/refund`);
const getOrder = async (orderId: string) =>
  Order.parse((await api.request('GET', `/api/orders/${orderId}`)).body);

/** Chair ×2 + Headphones ×1 with the 10% furniture coupon (spec §4 worked example). */
async function placeCouponOrder(): Promise<Order> {
  const res = await create({
    email: fx.gbEmail,
    items: [
      { productId: fx.ids.chair, quantity: 2 },
      { productId: fx.ids.headphones, quantity: 1 },
    ],
    couponCode: 'FURN10',
  });
  expect(res.status).toBe(201);
  return Order.parse(res.body);
}

describe('concurrency races (spec §8)', () => {
  it('[R-STK-1][R-STK-4] two orders for the last unit: one 201, one 409 INSUFFICIENT_STOCK, stock 0', async () => {
    await prisma.product.update({ where: { id: fx.ids.headphones }, data: { inStock: 1 } });
    const body = { email: fx.gbEmail, items: [{ productId: fx.ids.headphones, quantity: 1 }] };

    const results = await Promise.all([create(body), create(body)]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const loser = ErrorResponse.parse(results.find((r) => r.status === 409)!.body).error;
    expect(loser).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      details: { productId: fx.ids.headphones, requested: 1, available: 0 },
    });
    expect(await fx.stock(fx.ids.headphones)).toBe(0);
    expect(await fx.orderCount()).toBe(1);
  });

  it('[R-CPN-8][R-CPN-3] two orders with the same coupon: one 201, one 409 COUPON_ALREADY_USED, loser reserves nothing', async () => {
    const results = await Promise.all(
      [fx.ids.chair, fx.ids.kettle].map((productId) =>
        create({ email: fx.gbEmail, items: [{ productId, quantity: 1 }], couponCode: 'ALL20' }),
      ),
    );

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(errorCode(results.find((r) => r.status === 409)!)).toBe('COUPON_ALREADY_USED');
    expect(await fx.couponStatus(fx.ids.gb, 'ALL20')).toBe('reserved');
    expect(await fx.orderCount()).toBe(1);
    // The loser's stock decrement was rolled back with its transaction.
    expect((await fx.stock(fx.ids.chair)) + (await fx.stock(fx.ids.kettle))).toBe(25 + 40 - 1);
  });

  it('[R-PAY-4][R-IDM-2][R-PAY-6] payments racing the expiry handler just after expiresAt: expired exactly once, payments 409', async () => {
    const transitions = api.app.get(OrderTransitionsService);
    for (let i = 0; i < 5; i += 1) {
      const order = await placeCouponOrder();
      // Due now (DB time); each side reads clock_timestamp() after the lock, i.e. microseconds later. The exact
      // equality instant cannot be hit with a real clock; `expiresAt <= now` makes it count as due (R-PAY-4).
      await prisma.$executeRaw`UPDATE "Order" SET "expiresAt" = now() WHERE id = ${order.id}`;

      const [pay1, expiry1, pay2, expiry2] = await Promise.all([
        pay(order.id),
        transitions.expireOrder(order.id),
        pay(order.id),
        transitions.expireOrder(order.id),
      ]);

      // Exactly one of the four performs the expiry (a payment does it itself); the rest find it expired.
      for (const res of [pay1, pay2]) expect([res.status, errorCode(res)]).toEqual([409, 'ORDER_EXPIRED']);
      for (const expiry of [expiry1, expiry2]) expect(['expired', 'noop']).toContain(expiry.outcome);
      const final = await getOrder(order.id);
      expect([final.paymentStatus, final.orderStatus]).toEqual(['expired', 'cancelled']);
      expect(final.paymentAttempts).toEqual([]);
      expect(final.notifications).toEqual([]);
      expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
      expect(await fx.stock(fx.ids.chair)).toBe(25);
      expect(await fx.stock(fx.ids.headphones)).toBe(3);
      expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 0, abandoned: i + 1 });
    }
  });

  it('[R-PAY-4][R-IDM-2][R-PAY-6] payment racing an early expiry handler: paid exactly once, later expiry is a no-op', async () => {
    const transitions = api.app.get(OrderTransitionsService);
    const order = await placeCouponOrder();

    const [payRes, expiry] = await Promise.all([pay(order.id), transitions.expireOrder(order.id)]);

    expect(payRes.status).toBe(201);
    // Before the payment commits the order is not due yet; after it, it is no longer payable.
    expect(['not-due', 'noop']).toContain(expiry.outcome);
    await fx.makeOverdue(order.id);
    expect((await transitions.expireOrder(order.id)).outcome).toBe('noop');
    const final = await getOrder(order.id);
    expect([final.paymentStatus, final.orderStatus]).toEqual(['paid', 'confirmed']);
    expect(final.paymentAttempts).toHaveLength(1);
    expect(final.notifications).toHaveLength(1);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('redeemed');
    expect(await fx.stock(fx.ids.chair)).toBe(23);
    expect(await fx.stock(fx.ids.headphones)).toBe(2);
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
  });

  it('[R-REF-1][R-IDM-2][R-STK-3] two refunds of a paid order: one 200, one 409 ORDER_NOT_REFUNDABLE, stock restored once', async () => {
    const order = await placeCouponOrder();
    expect((await pay(order.id)).status).toBe(201);
    expect(await fx.stock(fx.ids.headphones)).toBe(2);

    const results = await Promise.all([refund(order.id), refund(order.id)]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(errorCode(results.find((r) => r.status === 409)!)).toBe('ORDER_NOT_REFUNDABLE');
    const final = await getOrder(order.id);
    expect([final.paymentStatus, final.orderStatus]).toEqual(['refunded', 'refunded']);
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.stock(fx.ids.headphones)).toBe(3);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
  });
});
