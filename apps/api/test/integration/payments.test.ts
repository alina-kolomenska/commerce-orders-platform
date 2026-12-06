import { randomUUID } from 'node:crypto';
import { ErrorResponse, Order, PaymentResponse } from '@orders/shared';
import { type Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ORDER_EMAIL_QUEUE, ORDER_EXPIRATION_QUEUE } from '../../src/infra/tokens.js';
import { OrderTransitionsService } from '../../src/orders/order-transitions.service.js';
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
const pay = (orderId: string, outcome: unknown) =>
  api.request('POST', `/api/orders/${orderId}/payments`, { outcome });
const refund = (orderId: string) => api.request('POST', `/api/orders/${orderId}/refund`);
const getOrder = async (orderId: string) =>
  Order.parse((await api.request('GET', `/api/orders/${orderId}`)).body);

/** Chair ×2 + Headphones ×1 with the 10% furniture coupon, as in the spec §4 worked example. */
async function placeCouponOrder(): Promise<Order> {
  const res = await api.request(
    'POST',
    '/api/orders',
    {
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 2 },
        { productId: fx.ids.headphones, quantity: 1 },
      ],
      couponCode: 'FURN10',
    },
    { 'idempotency-key': randomUUID() },
  );
  expect(res.status).toBe(201);
  return Order.parse(res.body);
}

describe('POST /api/orders/:id/payments', () => {
  it('[R-PAY-1][R-CPN-8][R-PAY-6] a successful payment confirms the order, redeems the coupon and counts the checkout', async () => {
    const order = await placeCouponOrder();
    const res = await pay(order.id, 'succeeded');

    expect(res.status).toBe(201);
    const { attempt, order: paid } = PaymentResponse.parse(res.body);
    expect(attempt).toMatchObject({ outcome: 'succeeded', failureReason: null });
    expect(paid).toMatchObject({
      paymentStatus: 'paid',
      orderStatus: 'confirmed',
      allowedActions: ['refund'],
    });
    // Spec §8 "Time": one DB instant, read after the order lock, for the check and every written timestamp.
    expect(paid.paidAt).toBe(attempt.createdAt);
    expect(paid.paymentAttempts.map((a) => a.id)).toEqual([attempt.id]);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('redeemed');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
    // Stock stays reserved: 25 − 2 chairs, 3 − 1 headphones.
    expect(await fx.stock(fx.ids.chair)).toBe(23);
    expect(await fx.stock(fx.ids.headphones)).toBe(2);
  });

  it('[R-EML-4][R-EML-1] commits exactly one rendered confirmation outbox row and enqueues email-<id>', async () => {
    const order = await placeCouponOrder();
    const { order: paid } = PaymentResponse.parse((await pay(order.id, 'succeeded')).body);

    expect(paid.notifications).toHaveLength(1);
    const notification = paid.notifications[0]!;
    // R-EML-2: the response never waits for delivery (no worker runs in this file).
    expect(notification).toMatchObject({ type: 'order_confirmation', status: 'pending', attemptCount: 0 });
    expect(notification.subject).toContain(order.id.slice(0, 8));
    expect(notification.body).toContain('Total paid (GBP): £263.97');
    const row = await prisma.emailNotificationLog.findUniqueOrThrow({ where: { id: notification.id } });
    expect(row.recipient).toBe(fx.gbEmail);

    const emailQueue = api.app.get<Queue>(ORDER_EMAIL_QUEUE);
    expect(await emailQueue.getJob(`email-${notification.id}`)).toBeDefined();
    const expirationQueue = api.app.get<Queue>(ORDER_EXPIRATION_QUEUE);
    expect(await expirationQueue.getJob(`expire-${order.id}`)).toBeUndefined();
  });

  it('[R-PAY-2] a failed attempt keeps the order payable, then a retry succeeds', async () => {
    const order = await placeCouponOrder();

    const failed = await pay(order.id, 'failed');
    expect(failed.status).toBe(201);
    const first = PaymentResponse.parse(failed.body);
    expect(first.attempt).toMatchObject({ outcome: 'failed' });
    expect(first.attempt.failureReason).toEqual(expect.any(String));
    expect(first.order).toMatchObject({
      paymentStatus: 'failed',
      orderStatus: 'pending',
      allowedActions: ['pay'],
    });
    expect(first.order.notifications).toEqual([]);
    // R-STK-3 / R-CPN-8: a failed attempt releases nothing.
    expect(await fx.stock(fx.ids.chair)).toBe(23);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('reserved');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 0, abandoned: 0 });

    const retry = PaymentResponse.parse((await pay(order.id, 'succeeded')).body);
    expect(retry.order.paymentStatus).toBe('paid');
    expect(retry.order.paymentAttempts.map((a) => a.outcome)).toEqual(['failed', 'succeeded']);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('redeemed');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
  });

  it('[R-PAY-5] rejects paying a paid or refunded order with 409 ORDER_NOT_PAYABLE and records nothing', async () => {
    const order = await placeCouponOrder();
    await pay(order.id, 'succeeded');

    const again = await pay(order.id, 'succeeded');
    expect(again.status).toBe(409);
    expect(errorCode(again)).toBe('ORDER_NOT_PAYABLE');

    await refund(order.id);
    const afterRefund = await pay(order.id, 'failed');
    expect(afterRefund.status).toBe(409);
    expect(errorCode(afterRefund)).toBe('ORDER_NOT_PAYABLE');

    expect((await getOrder(order.id)).paymentAttempts).toHaveLength(1);
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
  });

  it('[R-PAY-4] a payment at or after expiresAt commits the expiry, then returns 409 ORDER_EXPIRED', async () => {
    const order = await placeCouponOrder();
    await fx.makeOverdue(order.id);

    const res = await pay(order.id, 'succeeded');
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('ORDER_EXPIRED');

    const expired = await getOrder(order.id);
    expect(expired).toMatchObject({
      paymentStatus: 'expired',
      orderStatus: 'cancelled',
      allowedActions: [],
      paymentAttempts: [],
      notifications: [],
    });
    expect(expired.expiredAt).not.toBeNull();
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.stock(fx.ids.headphones)).toBe(3);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 0, abandoned: 1 });

    // R-PAY-5: an already expired order also answers ORDER_EXPIRED, with no further side effects.
    const again = await pay(order.id, 'failed');
    expect(errorCode(again)).toBe('ORDER_EXPIRED');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 0, abandoned: 1 });
  });

  it('[R-PAY-4][R-IDM-2] concurrent payments and expiries on an overdue order expire it exactly once', async () => {
    const order = await placeCouponOrder();
    await fx.makeOverdue(order.id);
    const transitions = api.app.get(OrderTransitionsService);

    const results = await Promise.all([
      pay(order.id, 'succeeded'),
      transitions.expireOrder(order.id),
      pay(order.id, 'succeeded'),
      transitions.expireOrder(order.id),
    ]);

    for (const res of [results[0], results[2]]) expect(errorCode(res)).toBe('ORDER_EXPIRED');
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.stock(fx.ids.headphones)).toBe(3);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 0, abandoned: 1 });
  });

  it('[R-PAY-4][R-IDM-2] a payment racing the expiry at expiresAt ends in exactly one consistent winner', async () => {
    const transitions = api.app.get(OrderTransitionsService);
    for (let i = 0; i < 5; i += 1) {
      const order = await placeCouponOrder();
      await prisma.$executeRaw`UPDATE "Order" SET "expiresAt" = now() + interval '40 milliseconds' WHERE id = ${order.id}`;
      await new Promise((resolve) => setTimeout(resolve, 40));
      await Promise.all([pay(order.id, 'succeeded'), transitions.expireOrder(order.id)]);
      // An expiry that ran early was a no-op; run it again now that the order is surely due.
      await new Promise((resolve) => setTimeout(resolve, 20));
      await transitions.expireOrder(order.id);

      const final = await getOrder(order.id);
      const counters = await fx.counters(fx.ids.gb);
      if (final.paymentStatus === 'paid') {
        expect(final.notifications).toHaveLength(1);
        expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('redeemed');
        expect(await fx.stock(fx.ids.headphones)).toBe(2);
        // Release the coupon and stock so the next iteration can reuse them.
        await refund(order.id);
      } else {
        expect(final.paymentStatus).toBe('expired');
        expect(final.notifications).toEqual([]);
        expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
      }
      expect(await fx.stock(fx.ids.headphones)).toBe(3);
      expect(counters.completed + counters.abandoned).toBe(i + 1);
    }
  });

  it('[R-IDM-2][R-PAY-6][R-EML-4] concurrent successful payments (double click, two tabs) confirm the order once', async () => {
    const order = await placeCouponOrder();

    const results = await Promise.all([1, 2, 3, 4].map(() => pay(order.id, 'succeeded')));

    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    for (const res of results.filter((r) => r.status === 409))
      expect(errorCode(res)).toBe('ORDER_NOT_PAYABLE');
    const paid = await getOrder(order.id);
    expect(paid.paymentStatus).toBe('paid');
    expect(paid.paymentAttempts).toHaveLength(1);
    expect(paid.notifications).toHaveLength(1);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('redeemed');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
    const emailQueue = api.app.get<Queue>(ORDER_EMAIL_QUEUE);
    expect(await emailQueue.getJob(`email-${paid.notifications[0]!.id}`)).toBeDefined();
  });

  it('returns 404 ORDER_NOT_FOUND for an unknown order and 400 for an invalid outcome', async () => {
    const missing = await pay(randomUUID(), 'succeeded');
    expect(missing.status).toBe(404);
    expect(errorCode(missing)).toBe('ORDER_NOT_FOUND');

    const order = await placeCouponOrder();
    const invalid = await pay(order.id, 'maybe');
    expect(invalid.status).toBe(400);
    expect(errorCode(invalid)).toBe('VALIDATION_ERROR');
  });
});

describe('POST /api/orders/:id/refund', () => {
  it('[R-REF-2][R-STK-3][R-CPN-8][R-PAY-7] refunds a paid order, restores stock, releases the coupon, keeps the counter', async () => {
    const order = await placeCouponOrder();
    await pay(order.id, 'succeeded');

    const res = await refund(order.id);
    expect(res.status).toBe(200);
    const refunded = Order.parse(res.body);
    expect(refunded).toMatchObject({
      paymentStatus: 'refunded',
      orderStatus: 'refunded',
      allowedActions: [],
    });
    expect(refunded.refundedAt).not.toBeNull();
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.stock(fx.ids.headphones)).toBe(3);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
    expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 1, abandoned: 0 });
  });

  it('[R-CPN-8] a released coupon can be used on a new order', async () => {
    const order = await placeCouponOrder();
    await pay(order.id, 'succeeded');
    await refund(order.id);
    await placeCouponOrder();
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('reserved');
  });

  it('[R-STK-2][R-STK-3] restores a backordered product to its previous negative-or-zero level', async () => {
    const created = await api.request(
      'POST',
      '/api/orders',
      { email: fx.gbEmail, items: [{ productId: fx.ids.desk, quantity: 2 }] },
      { 'idempotency-key': randomUUID() },
    );
    const order = Order.parse(created.body);
    expect(await fx.stock(fx.ids.desk)).toBe(-2);
    await pay(order.id, 'succeeded');
    await refund(order.id);
    expect(await fx.stock(fx.ids.desk)).toBe(0);
  });

  it('[R-REF-1][R-IDM-2] rejects refunding an unpaid or already refunded order with 409 ORDER_NOT_REFUNDABLE', async () => {
    const order = await placeCouponOrder();
    const unpaid = await refund(order.id);
    expect(unpaid.status).toBe(409);
    expect(errorCode(unpaid)).toBe('ORDER_NOT_REFUNDABLE');

    await pay(order.id, 'succeeded');
    const [a, b] = await Promise.all([refund(order.id), refund(order.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
  });

  it('returns 404 ORDER_NOT_FOUND for an unknown order', async () => {
    const res = await refund(randomUUID());
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe('ORDER_NOT_FOUND');
  });
});
