import { randomUUID } from 'node:crypto';
import { ErrorResponse, Order, OrderQuote } from '@orders/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersService } from '../../src/orders/orders.service.js';
import { cleanupFixtures, createFixture } from './fixtures.js';
import { createTestPrisma } from './test-db.js';
import { startTestApp, testConfig, type TestApp, type TestResponse } from './test-app.js';

const prisma = createTestPrisma();
const config = testConfig();
let api: TestApp;
let fx: Awaited<ReturnType<typeof createFixture>>;

beforeAll(async () => {
  api = await startTestApp(config);
});
beforeEach(async () => {
  fx = await createFixture(prisma);
});
afterAll(async () => {
  await api?.close();
  await cleanupFixtures(prisma);
  await prisma.$disconnect();
});

const create = (body: unknown, key: string = randomUUID()) =>
  api.request('POST', '/api/orders', body, { 'idempotency-key': key });
const preview = (body: unknown) => api.request('POST', '/api/orders/preview', body);
const errorCode = (res: TestResponse) => ErrorResponse.parse(res.body).error.code;

describe('[R-CUS] customer identification', () => {
  it('[R-CUS-1] finds the customer case-insensitively after trimming the email', async () => {
    const res = await create({
      email: `  ${fx.gbEmail.toUpperCase()} `,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
    });
    expect(res.status).toBe(201);
    expect(Order.parse(res.body).customer).toEqual({ id: fx.ids.gb, name: 'GB Tester', email: fx.gbEmail });
  });

  it('[R-CUS-2] rejects an unknown email with 422 CUSTOMER_NOT_FOUND', async () => {
    const res = await create({
      email: 'nobody@example.com',
      items: [{ productId: fx.ids.chair, quantity: 1 }],
    });
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('CUSTOMER_NOT_FOUND');
  });

  it('[R-CUS-3] snapshots country, currency and VAT rate from the customer profile', async () => {
    const res = await create({ email: fx.ieEmail, items: [{ productId: fx.ids.lock, quantity: 1 }] });
    expect(Order.parse(res.body)).toMatchObject({
      deliveryCountry: 'IE',
      currency: 'EUR',
      vatRateBps: 2300,
      subtotalMinor: 1050,
      vatMinor: 242,
      totalMinor: 1292,
    });
  });
});

describe('[R-ORD] order lines', () => {
  it('[R-ORD-1] rejects an empty order and quantities outside 1–100 with 400 VALIDATION_ERROR', async () => {
    for (const items of [
      [],
      [{ productId: fx.ids.chair, quantity: 0 }],
      [{ productId: fx.ids.chair, quantity: 101 }],
    ]) {
      const res = await create({ email: fx.gbEmail, items });
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('VALIDATION_ERROR');
    }
    expect(await fx.orderCount()).toBe(0);
  });

  it('[R-ORD-2] rejects duplicate productIds with 400 VALIDATION_ERROR', async () => {
    const line = { productId: fx.ids.chair, quantity: 1 };
    const res = await create({ email: fx.gbEmail, items: [line, line] });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });

  it('[R-ORD-3] rejects unknown products with 422 PRODUCT_NOT_FOUND and reserves nothing', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 1 },
        { productId: 'it_missing', quantity: 1 },
      ],
      couponCode: 'ALL20',
    });
    expect(res.status).toBe(422);
    expect(ErrorResponse.parse(res.body).error).toMatchObject({
      code: 'PRODUCT_NOT_FOUND',
      details: { productIds: ['it_missing'] },
    });
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.couponStatus(fx.ids.gb, 'ALL20')).toBe('available');
    expect(await fx.orderCount()).toBe(0);
  });

  it('[R-ORD-4] snapshots names, prices, categories and the coupon; catalogue changes do not alter the order', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 2 }],
      couponCode: 'FURN10',
    });
    const order = Order.parse(res.body);
    await prisma.product.update({
      where: { id: fx.ids.chair },
      data: { name: 'Renamed', priceGbpMinor: 1, category: 'electronics' },
    });
    await prisma.discountCoupon.updateMany({
      where: { customerId: fx.ids.gb, code: 'FURN10' },
      data: { discountPercentage: 50, category: null },
    });

    const row = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, coupon: true },
    });
    expect(row.items).toEqual([
      expect.objectContaining({
        productName: 'Chair',
        unitPriceMinor: 4999,
        category: 'furniture',
        quantity: 2,
      }),
    ]);
    expect(row.couponId).toBe(row.coupon?.id);
    expect({ code: row.couponCode, pct: row.discountPercentage, category: row.couponCategory }).toEqual({
      code: 'FURN10',
      pct: 10,
      category: 'furniture',
    });
    expect(Order.parse(order).lines[0]).toMatchObject({ unitPriceMinor: 4999, discountMinor: 1000 });
  });
});

describe('[R-CUR] currency', () => {
  it('[R-CUR-1] rejects products without a price in the customer currency and reserves nothing', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 1 },
        { productId: fx.ids.lock, quantity: 1 },
      ],
    });
    expect(res.status).toBe(422);
    expect(ErrorResponse.parse(res.body).error).toMatchObject({
      code: 'PRICE_NOT_AVAILABLE_IN_CURRENCY',
      details: { productIds: [fx.ids.lock] },
    });
    expect(await fx.stock(fx.ids.chair)).toBe(25);
  });
});

describe('[R-CPN] coupons', () => {
  it("[R-CPN-1] cannot apply another customer's coupon (422 COUPON_NOT_FOUND)", async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
      couponCode: 'IRL15',
    });
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('COUPON_NOT_FOUND');
    expect(await fx.couponStatus(fx.ids.ie, 'IRL15')).toBe('available');
  });

  it('[R-CPN-2] matches coupon codes case-insensitively', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
      couponCode: ' all20 ',
    });
    expect(res.status).toBe(201);
    expect(Order.parse(res.body).coupon).toEqual({ code: 'ALL20', discountPercentage: 20, category: null });
  });

  it('[R-CPN-3] rejects expired (422 COUPON_EXPIRED) and already reserved (409 COUPON_ALREADY_USED) coupons', async () => {
    const items = [{ productId: fx.ids.chair, quantity: 1 }];
    const expired = await create({ email: fx.gbEmail, items, couponCode: 'OLD15' });
    expect([expired.status, errorCode(expired)]).toEqual([422, 'COUPON_EXPIRED']);
    const used = await create({ email: fx.gbEmail, items, couponCode: 'USED10' });
    expect([used.status, errorCode(used)]).toEqual([409, 'COUPON_ALREADY_USED']);
    expect(await fx.stock(fx.ids.chair)).toBe(25);
  });

  it('[R-CPN-4] a category coupon discounts only matching lines (spec §4 worked example)', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 2 },
        { productId: fx.ids.headphones, quantity: 1 },
      ],
      couponCode: 'FURN10',
    });
    const order = Order.parse(res.body);
    expect(order).toMatchObject({
      subtotalMinor: 22997,
      discountMinor: 1000,
      netMinor: 21997,
      vatMinor: 4400,
      totalMinor: 26397,
    });
    expect(order.lines.map((l) => [l.productId, l.discountMinor, l.totalMinor])).toEqual([
      [fx.ids.chair, 1000, 10798],
      [fx.ids.headphones, 0, 15599],
    ]);
  });

  it('[R-CPN-4] an all-products coupon discounts every line', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 1 },
        { productId: fx.ids.headphones, quantity: 1 },
      ],
      couponCode: 'ALL20',
    });
    expect(Order.parse(res.body).lines.map((l) => l.discountMinor)).toEqual([1000, 2600]);
  });

  it('[R-CPN-5] rejects a category coupon that matches no line (422 COUPON_NOT_APPLICABLE) and keeps it available', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.headphones, quantity: 1 }],
      couponCode: 'FURN10',
    });
    expect([res.status, errorCode(res)]).toEqual([422, 'COUPON_NOT_APPLICABLE']);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
    expect(await fx.stock(fx.ids.headphones)).toBe(3);
  });

  it('[R-CPN-6] accepts at most one coupon code', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
      couponCode: ['ALL20', 'FURN10'],
    });
    expect([res.status, errorCode(res)]).toEqual([400, 'VALIDATION_ERROR']);
  });

  it('[R-CPN-7] a 100% coupon gives a zero total', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
      couponCode: 'FREE100',
    });
    expect(Order.parse(res.body)).toMatchObject({
      discountMinor: 4999,
      netMinor: 0,
      vatMinor: 0,
      totalMinor: 0,
    });
  });

  it('[R-CPN-8] order creation reserves the coupon', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
      couponCode: 'ALL20',
    });
    expect(res.status).toBe(201);
    expect(await fx.couponStatus(fx.ids.gb, 'ALL20')).toBe('reserved');
    const again = await create({
      email: fx.gbEmail,
      items: [{ productId: fx.ids.chair, quantity: 1 }],
      couponCode: 'ALL20',
    });
    expect([again.status, errorCode(again)]).toEqual([409, 'COUPON_ALREADY_USED']);
  });

  it('[R-CPN-8] two concurrent orders with the same coupon: one succeeds, one 409 COUPON_ALREADY_USED', async () => {
    const results = await Promise.all(
      [fx.ids.chair, fx.ids.kettle].map((productId) =>
        create({ email: fx.gbEmail, items: [{ productId, quantity: 1 }], couponCode: 'ALL20' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(errorCode(results.find((r) => r.status === 409)!)).toBe('COUPON_ALREADY_USED');
    expect(await fx.orderCount()).toBe(1);
    // The loser's stock decrement was rolled back.
    expect((await fx.stock(fx.ids.chair)) + (await fx.stock(fx.ids.kettle))).toBe(25 + 40 - 1);
  });
});

describe('[R-STK] stock', () => {
  it('[R-STK-1] rejects the whole order with 409 INSUFFICIENT_STOCK and reserves nothing', async () => {
    const res = await create({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 2 },
        { productId: fx.ids.headphones, quantity: 4 },
      ],
      couponCode: 'ALL20',
    });
    expect(res.status).toBe(409);
    expect(ErrorResponse.parse(res.body).error).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      details: { productId: fx.ids.headphones, requested: 4, available: 3 },
    });
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.couponStatus(fx.ids.gb, 'ALL20')).toBe('available');
    expect(await fx.orderCount()).toBe(0);
  });

  it('[R-STK-1] decrements stock for every line', async () => {
    await create({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 2 },
        { productId: fx.ids.headphones, quantity: 3 },
      ],
    });
    expect([await fx.stock(fx.ids.chair), await fx.stock(fx.ids.headphones)]).toEqual([23, 0]);
  });

  it('[R-STK-1][R-STK-4] 10 concurrent orders for a product with stock 3: exactly 3 succeed', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        create({ email: fx.gbEmail, items: [{ productId: fx.ids.headphones, quantity: 1 }] }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409).map(errorCode)).toEqual(
      Array(7).fill('INSUFFICIENT_STOCK'),
    );
    expect(await fx.stock(fx.ids.headphones)).toBe(0);
  });

  it('[R-STK-4] concurrent orders listing the same products in opposite order never deadlock', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => {
        const items = [
          { productId: fx.ids.chair, quantity: 1 },
          { productId: fx.ids.kettle, quantity: 1 },
        ];
        return create({ email: fx.gbEmail, items: i % 2 ? items.reverse() : items });
      }),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect([await fx.stock(fx.ids.chair), await fx.stock(fx.ids.kettle)]).toEqual([19, 34]);
  });

  it('[R-STK-2] a backorder product can go negative', async () => {
    const res = await create({ email: fx.gbEmail, items: [{ productId: fx.ids.desk, quantity: 2 }] });
    expect(res.status).toBe(201);
    expect(await fx.stock(fx.ids.desk)).toBe(-2);
  });
});

describe('[R-IDM-1] idempotency', () => {
  const body = () => ({
    email: fx.gbEmail,
    items: [{ productId: fx.ids.headphones, quantity: 3 }],
    couponCode: 'ALL20',
  });

  it('[R-IDM-1] requires a UUID Idempotency-Key (400 IDEMPOTENCY_KEY_REQUIRED)', async () => {
    const missing = await api.request('POST', '/api/orders', body());
    expect([missing.status, errorCode(missing)]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    const malformed = await create(body(), 'not-a-uuid');
    expect([malformed.status, errorCode(malformed)]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    expect(await fx.orderCount()).toBe(0);
  });

  it('[R-IDM-1] a sequential replay returns the original order with 200 and reserves nothing again', async () => {
    const key = randomUUID();
    const first = await create(body(), key);
    const replay = await create(body(), key);
    expect([first.status, replay.status]).toEqual([201, 200]);
    expect(Order.parse(replay.body).id).toBe(Order.parse(first.body).id);
    expect(await fx.stock(fx.ids.headphones)).toBe(0);
    expect(await fx.couponStatus(fx.ids.gb, 'ALL20')).toBe('reserved');
    expect(await fx.orderCount()).toBe(1);
  });

  it('[R-IDM-1] concurrent replays holding the coupon and the last unit of stock create one order', async () => {
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 5 }, () => create(body(), key)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => Order.parse(r.body).id)).size).toBe(1);
    expect(await fx.orderCount()).toBe(1);
    expect(await fx.stock(fx.ids.headphones)).toBe(0);
    expect(await fx.couponStatus(fx.ids.gb, 'ALL20')).toBe('reserved');
  });

  it('[R-IDM-1] a same-key request whose step-0 lookup missed the committed original still gets 200, not COUPON_ALREADY_USED', async () => {
    const key = randomUUID();
    const first = await create(body(), key);
    // Simulates the window where the original commits between this request's step 0 and its coupon read.
    const service = api.app.get(OrdersService);
    const spy = vi.spyOn(service as unknown as { findReplay: () => Promise<null> }, 'findReplay');
    spy.mockResolvedValueOnce(null);
    try {
      const replay = await create(body(), key);
      expect(replay.status).toBe(200);
      expect(Order.parse(replay.body).id).toBe(Order.parse(first.body).id);
    } finally {
      spy.mockRestore();
    }
    expect(await fx.orderCount()).toBe(1);
  });

  it('[R-IDM-1] the same key with a different body → 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const key = randomUUID();
    await create(body(), key);
    const res = await create({ ...body(), couponCode: undefined }, key);
    expect([res.status, errorCode(res)]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
  });
});

describe('order creation result (spec §8)', () => {
  it('[R-PAY-3] sets expiresAt = DB now() + ORDER_PAYMENT_TTL_MS and returns a payable pending order', async () => {
    const res = await create({ email: fx.gbEmail, items: [{ productId: fx.ids.chair, quantity: 1 }] });
    const order = Order.parse(res.body);
    const [db] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    const ttl = new Date(order.expiresAt).getTime() - new Date(order.createdAt).getTime();
    expect(Math.abs(ttl - config.ORDER_PAYMENT_TTL_MS)).toBeLessThan(1_000);
    expect(new Date(order.expiresAt).getTime()).toBeGreaterThan(db!.now.getTime());
    expect(order).toMatchObject({
      orderStatus: 'pending',
      paymentStatus: 'pending',
      allowedActions: ['pay'],
      paidAt: null,
      paymentAttempts: [],
      notifications: [],
    });
  });

  it('[R-PAY-3] enqueues a delayed expire-<orderId> job after commit', async () => {
    const res = await create({ email: fx.gbEmail, items: [{ productId: fx.ids.chair, quantity: 1 }] });
    const order = Order.parse(res.body);
    const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    const queue = new Queue('order-expiration', { connection, prefix: config.BULLMQ_PREFIX });
    try {
      const job = await queue.getJob(`expire-${order.id}`);
      expect(job?.data).toEqual({ orderId: order.id });
      expect(await job?.getState()).toBe('delayed');
      const dueAt = job!.timestamp + (job!.opts.delay ?? 0);
      expect(Math.abs(dueAt - new Date(order.expiresAt).getTime())).toBeLessThan(1_000);
      expect(job?.opts).toMatchObject({
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
      });
      await job?.remove();
    } finally {
      await queue.close();
      connection.disconnect();
    }
  });
});

describe('POST /api/orders/preview', () => {
  it('returns the quote without reserving stock or the coupon', async () => {
    const res = await preview({
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 2 },
        { productId: fx.ids.headphones, quantity: 1 },
      ],
      couponCode: 'FURN10',
    });
    expect(res.status).toBe(200);
    expect(OrderQuote.parse(res.body)).toMatchObject({
      currency: 'GBP',
      vatRateBps: 2000,
      totalMinor: 26397,
    });
    expect(await fx.stock(fx.ids.chair)).toBe(25);
    expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
    expect(await fx.orderCount()).toBe(0);
  });

  it('[R-STK-1][R-CPN-3] reports the same error as creation when stock is short and the coupon is used', async () => {
    const body = {
      email: fx.gbEmail,
      items: [{ productId: fx.ids.lamp, quantity: 1 }],
      couponCode: 'USED10',
    };
    const quoted = await preview(body);
    const created = await create(body);
    expect([quoted.status, errorCode(quoted)]).toEqual([created.status, errorCode(created)]);
    expect(errorCode(created)).toBe('INSUFFICIENT_STOCK');
  });

  it('[R-STK-1] reports insufficient stock from a non-locking read (409)', async () => {
    const res = await preview({ email: fx.gbEmail, items: [{ productId: fx.ids.lamp, quantity: 1 }] });
    expect(res.status).toBe(409);
    expect(ErrorResponse.parse(res.body).error).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      details: { productId: fx.ids.lamp, requested: 1, available: 0 },
    });
  });
});
