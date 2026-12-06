import { randomUUID } from 'node:crypto';
import { type INestApplicationContext } from '@nestjs/common';
import { Order, PaymentResponse } from '@orders/shared';
import { type Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AppConfig } from '../../src/config/config.js';
import {
  ORDER_EMAIL_QUEUE,
  ORDER_EXPIRATION_QUEUE,
  ORDER_MAINTENANCE_QUEUE,
} from '../../src/infra/tokens.js';
import { NotificationsService } from '../../src/notifications/notifications.service.js';
import { OrderTransitionsService } from '../../src/orders/order-transitions.service.js';
import { ReconcileService } from '../../src/maintenance/reconcile.service.js';
import { type EmailTransport } from '../../src/notifications/email-transport.js';
import { createWorkerApp } from '../../src/worker-app.js';
import { type WorkerPorts } from '../../src/worker/worker.module.js';
import { cleanupFixtures, createFixture } from './fixtures.js';
import { createTestPrisma } from './test-db.js';
import { startTestApp, testConfig, type TestApp } from './test-app.js';

const prisma = createTestPrisma();
// One BullMQ prefix for the whole file, shared by the API apps and every worker started here.
const config: AppConfig = {
  ...testConfig(),
  // Tests call the sweeps directly; keep the scheduled reconcile out of the way.
  RECONCILE_INTERVAL_MS: 3_600_000,
  EMAIL_RETRY_BACKOFF_MS: 50,
};
const SHORT_TTL_MS = 1_500;
let api: TestApp;
let apiShortTtl: TestApp;
let fx: Awaited<ReturnType<typeof createFixture>>;
const workers: INestApplicationContext[] = [];

async function startWorker(
  overrides: Partial<AppConfig> = {},
  ports: WorkerPorts = {},
): Promise<INestApplicationContext> {
  const worker = await createWorkerApp({ ...config, ...overrides }, { logger: false }, ports);
  await worker.init();
  workers.push(worker);
  return worker;
}

async function stopWorker(worker: INestApplicationContext): Promise<void> {
  workers.splice(workers.indexOf(worker), 1);
  await worker.close();
}

beforeAll(async () => {
  api = await startTestApp(config);
  apiShortTtl = await startTestApp({ ...config, ORDER_PAYMENT_TTL_MS: SHORT_TTL_MS });
});
beforeEach(async () => {
  fx = await createFixture(prisma);
});
afterEach(async () => {
  await Promise.all(workers.splice(0).map((w) => w.close()));
});
afterAll(async () => {
  await apiShortTtl?.close();
  await api?.close();
  await cleanupFixtures(prisma);
  await prisma.$disconnect();
});

async function waitFor<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`waitFor timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const orderRow = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });
const notificationRow = (id: string) => prisma.emailNotificationLog.findUniqueOrThrow({ where: { id } });

async function placeOrder(app: TestApp = api): Promise<Order> {
  const res = await app.request(
    'POST',
    '/api/orders',
    {
      email: fx.gbEmail,
      items: [
        { productId: fx.ids.chair, quantity: 2 },
        { productId: fx.ids.desk, quantity: 1 },
      ],
      couponCode: 'FURN10',
    },
    { 'idempotency-key': randomUUID() },
  );
  expect(res.status).toBe(201);
  return Order.parse(res.body);
}

/** No coupon, other customer: independent of the GB order's stock and coupon. */
async function placeIeOrder(): Promise<Order> {
  const res = await api.request(
    'POST',
    '/api/orders',
    { email: fx.ieEmail, items: [{ productId: fx.ids.lock, quantity: 1 }] },
    { 'idempotency-key': randomUUID() },
  );
  expect(res.status).toBe(201);
  return Order.parse(res.body);
}

async function placePaidOrder(): Promise<{ order: Order; notificationId: string }> {
  const order = await placeOrder();
  const res = await api.request('POST', `/api/orders/${order.id}/payments`, { outcome: 'succeeded' });
  const paid = PaymentResponse.parse(res.body).order;
  return { order: paid, notificationId: paid.notifications[0]!.id };
}

async function expectExpiredAndReleased(orderId: string): Promise<void> {
  const row = await orderRow(orderId);
  expect(row).toMatchObject({ paymentStatus: 'expired', orderStatus: 'cancelled' });
  expect(row.expiredAt).not.toBeNull();
  expect(await fx.stock(fx.ids.chair)).toBe(25);
  // R-STK-2: the backordered desk went to −1 and is restored to 0.
  expect(await fx.stock(fx.ids.desk)).toBe(0);
  expect(await fx.couponStatus(fx.ids.gb, 'FURN10')).toBe('available');
  expect(await fx.counters(fx.ids.gb)).toEqual({ completed: 0, abandoned: 1 });
}

describe('order-expiration worker (spec §7)', () => {
  it('[R-PAY-3][R-STK-2][R-CPN-8] the worker alone expires an unpaid order and releases stock and coupon', async () => {
    await startWorker();
    const order = await placeOrder(apiShortTtl);
    expect(await fx.stock(fx.ids.desk)).toBe(-1);

    await waitFor(
      () => orderRow(order.id),
      (o) => o.paymentStatus === 'expired',
    );
    await expectExpiredAndReleased(order.id);
  });

  it('[R-PAY-3] the delayed job survives a worker restart before it is due', async () => {
    const first = await startWorker();
    const order = await placeOrder(apiShortTtl);
    await stopWorker(first);
    expect((await orderRow(order.id)).paymentStatus).toBe('pending');

    await startWorker();
    await waitFor(
      () => orderRow(order.id),
      (o) => o.paymentStatus === 'expired',
    );
    await expectExpiredAndReleased(order.id);
  });

  it('[R-PAY-3] an expiry job that runs before expiresAt is moved back to delayed and expires on time', async () => {
    await startWorker();
    const order = await placeOrder(apiShortTtl);
    const job = await api.app.get<Queue>(ORDER_EXPIRATION_QUEUE).getJob(`expire-${order.id}`);
    await job!.promote();

    await waitFor(
      () => job!.getState(),
      (state) => state === 'delayed',
      1_000,
    );
    expect((await orderRow(order.id)).paymentStatus).toBe('pending');

    const expired = await waitFor(
      () => orderRow(order.id),
      (o) => o.paymentStatus === 'expired',
    );
    expect(expired.expiredAt!.getTime()).toBeGreaterThanOrEqual(expired.expiresAt.getTime());
  });

  it('[R-PAY-6][R-IDM-2] repeated expiry jobs and sweeps count the abandoned order once', async () => {
    const worker = await startWorker();
    const order = await placeOrder();
    await fx.makeOverdue(order.id);
    const reconcile = worker.get(ReconcileService);
    const transitions = worker.get(OrderTransitionsService);

    const results = await Promise.all([
      reconcile.sweepExpiredOrders(),
      transitions.expireOrder(order.id),
      reconcile.sweepExpiredOrders(),
    ]);
    expect(results[1].outcome === 'expired' || results[1].outcome === 'noop').toBe(true);
    expect(await transitions.expireOrder(order.id)).toEqual({ outcome: 'noop' });

    await expectExpiredAndReleased(order.id);
  });

  it('[R-PAY-3] the reconcile sweep expires an overdue order whose job was lost', async () => {
    const worker = await startWorker();
    const order = await placeOrder();
    await api.app.get<Queue>(ORDER_EXPIRATION_QUEUE).remove(`expire-${order.id}`);
    await fx.makeOverdue(order.id);

    await worker.get(ReconcileService).sweepExpiredOrders();
    await expectExpiredAndReleased(order.id);
  });

  it('[R-PAY-3] the sweep pages past an overdue order that keeps failing to expire', async () => {
    const stuck = await placeOrder();
    // Coupon no longer reserved: the R-CPN-8 compare-and-set throws on every attempt to expire this order.
    await prisma.discountCoupon.updateMany({
      where: { code: 'FURN10', customerId: fx.ids.gb },
      data: { status: 'redeemed' },
    });
    const ok = await placeIeOrder();
    await prisma.$executeRaw`UPDATE "Order" SET "expiresAt" = now() - interval '2 hours' WHERE id = ${stuck.id}`;
    await prisma.$executeRaw`UPDATE "Order" SET "expiresAt" = now() - interval '1 hour' WHERE id = ${ok.id}`;
    const worker = await startWorker();

    expect(await worker.get(ReconcileService).sweepExpiredOrders({ batchSize: 1 })).toBe(1);
    expect((await orderRow(ok.id)).paymentStatus).toBe('expired');
    expect((await orderRow(stuck.id)).paymentStatus).toBe('pending');
  });

  it('registers the reconcile job scheduler on start', async () => {
    await startWorker();
    // Registration runs in the background so a Redis outage cannot block start-up.
    const scheduler = await waitFor(
      () => api.app.get<Queue>(ORDER_MAINTENANCE_QUEUE).getJobScheduler('reconcile'),
      (found) => Boolean(found),
    );
    expect(scheduler?.every).toBe(config.RECONCILE_INTERVAL_MS);
  });
});

describe('order-confirmation-email worker (spec §7)', () => {
  it('[R-EML-3][R-EML-5] fail-first-n recovers to sent after a retry, and the order stays paid', async () => {
    await startWorker({ EMAIL_SIMULATION_MODE: 'fail-first-n', EMAIL_FAIL_FIRST_N: 2 });
    const { order, notificationId } = await placePaidOrder();

    const sent = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'sent',
    );
    expect(sent.attemptCount).toBe(3);
    expect(sent.sentAt).not.toBeNull();
    expect(sent.lastAttemptAt).not.toBeNull();
    expect(sent.lastError).toMatch(/simulated/i);
    expect((await orderRow(order.id)).paymentStatus).toBe('paid');
  });

  it('[R-EML-3][R-EML-5] always-fail marks the notification failed after 5 attempts and leaves the order paid', async () => {
    await startWorker({ EMAIL_SIMULATION_MODE: 'always-fail' });
    const { order, notificationId } = await placePaidOrder();

    const failed = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'failed',
    );
    expect(failed.attemptCount).toBe(5);
    expect(failed.sentAt).toBeNull();
    expect((await orderRow(order.id)).paymentStatus).toBe('paid');
  });

  it('[R-EML-5] shows retrying with the last error between attempts', async () => {
    await startWorker({ EMAIL_SIMULATION_MODE: 'always-fail' });
    const { notificationId } = await placePaidOrder();

    const retrying = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'retrying',
    );
    // The backoff comes from the producer's job options (50 ms here), so only the range is deterministic.
    expect(retrying.attemptCount).toBeGreaterThanOrEqual(1);
    expect(retrying.attemptCount).toBeLessThan(5);
    expect(retrying.lastError).toMatch(/simulated/i);
    expect(retrying.sentAt).toBeNull();
  });

  it('[R-EML-4] the outbox sweep delivers a committed notification whose enqueue was lost', async () => {
    const { notificationId } = await placePaidOrder();
    await api.app.get<Queue>(ORDER_EMAIL_QUEUE).remove(`email-${notificationId}`);
    await prisma.$executeRaw`UPDATE "EmailNotificationLog" SET "updatedAt" = now() - interval '3 minutes' WHERE id = ${notificationId}`;

    const worker = await startWorker({ EMAIL_SIMULATION_MODE: 'success' });
    await worker.get(ReconcileService).sweepOutbox();

    const sent = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'sent',
    );
    expect(sent.attemptCount).toBe(1);
  });

  it('[R-EML-4] the outbox sweep pages past older rows whose jobs are still waiting', async () => {
    const { notificationId: waiting } = await placePaidOrder();
    const ie = await placeIeOrder();
    const paid = await api.request('POST', `/api/orders/${ie.id}/payments`, { outcome: 'succeeded' });
    const lost = PaymentResponse.parse(paid.body).order.notifications[0]!.id;
    const queue = api.app.get<Queue>(ORDER_EMAIL_QUEUE);
    // An older row whose job is parked (delayed for an hour), then a newer row whose enqueue was lost.
    await queue.remove(`email-${waiting}`);
    await queue.add(
      'order_confirmation',
      { notificationId: waiting },
      { jobId: `email-${waiting}`, delay: 3_600_000 },
    );
    await queue.remove(`email-${lost}`);
    await prisma.$executeRaw`UPDATE "EmailNotificationLog" SET "updatedAt" = now() - interval '10 minutes' WHERE id = ${waiting}`;
    await prisma.$executeRaw`UPDATE "EmailNotificationLog" SET "updatedAt" = now() - interval '5 minutes' WHERE id = ${lost}`;

    const worker = await startWorker({ EMAIL_SIMULATION_MODE: 'success' });
    await worker.get(ReconcileService).sweepOutbox({ batchSize: 1 });

    await waitFor(
      () => notificationRow(lost),
      (n) => n.status === 'sent',
    );
    expect((await notificationRow(waiting)).status).toBe('pending');
  }, 15_000);

  it('[R-EML-4a][R-IDM-2] delivering an already sent notification is a no-op', async () => {
    const worker = await startWorker({ EMAIL_SIMULATION_MODE: 'success' });
    const { notificationId } = await placePaidOrder();
    const sent = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'sent',
    );

    const result = await worker.get(NotificationsService).deliver(notificationId, { finalAttempt: false });
    expect(result).toBe('noop');
    expect(await notificationRow(notificationId)).toMatchObject({
      status: 'sent',
      attemptCount: sent.attemptCount,
      sentAt: sent.sentAt,
    });
  });
});

describe('outbox sweep recovery (spec §7)', () => {
  it('[R-EML-4][R-EML-5] re-runs a notification whose BullMQ job already failed but whose row never recorded it', async () => {
    const failing = await startWorker({ EMAIL_SIMULATION_MODE: 'always-fail' });
    const { notificationId } = await placePaidOrder();
    await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'failed',
    );
    const queue = api.app.get<Queue>(ORDER_EMAIL_QUEUE);
    await waitFor(
      async () => (await queue.getJob(`email-${notificationId}`))?.getState(),
      (state) => state === 'failed',
    );
    await stopWorker(failing);
    // As if the final status write was lost (e.g. Postgres unreachable during the last attempt).
    await prisma.$executeRaw`UPDATE "EmailNotificationLog" SET status = 'retrying', "updatedAt" = now() - interval '3 minutes' WHERE id = ${notificationId}`;

    const worker = await startWorker({ EMAIL_SIMULATION_MODE: 'success' });
    await worker.get(ReconcileService).sweepOutbox();

    const sent = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'sent',
    );
    expect(sent.attemptCount).toBe(6);
  }, 20_000);
});

describe('asynchronous delivery (R-EML-2)', () => {
  it('[R-EML-4a] a send that never answers times out and is retried, ending failed after the last attempt', async () => {
    const never: EmailTransport = { send: () => new Promise<void>(() => undefined) };
    await startWorker({ EMAIL_SEND_TIMEOUT_MS: 100 }, { emailTransport: never });
    const order = await placeOrder();
    const res = await api.request('POST', `/api/orders/${order.id}/payments`, { outcome: 'succeeded' });
    const notificationId = PaymentResponse.parse(res.body).order.notifications[0]!.id;

    const failed = await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'failed',
    );
    expect(failed).toMatchObject({ attemptCount: 5, sentAt: null });
    expect(failed.lastError).toMatch(/timed out/i);
  }, 15_000);

  it('[R-EML-2] the payment responds while the transport hangs, and the email stays pending', async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    const sends: string[] = [];
    const hanging: EmailTransport = {
      send: async (email) => {
        sends.push(email.idempotencyKey);
        await released;
      },
    };
    await startWorker({}, { emailTransport: hanging });
    const order = await placeOrder();

    const res = await api.request('POST', `/api/orders/${order.id}/payments`, { outcome: 'succeeded' });
    expect(res.status).toBe(201);
    const notificationId = PaymentResponse.parse(res.body).order.notifications[0]!.id;

    await waitFor(
      () => Promise.resolve(sends.length),
      (n) => n === 1,
    );
    expect(sends).toEqual([notificationId]);
    expect(await notificationRow(notificationId)).toMatchObject({
      status: 'pending',
      attemptCount: 1,
      sentAt: null,
    });
    expect((await orderRow(order.id)).paymentStatus).toBe('paid');

    release();
    await waitFor(
      () => notificationRow(notificationId),
      (n) => n.status === 'sent',
    );
  });
});
