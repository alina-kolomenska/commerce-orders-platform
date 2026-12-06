import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Order as OrderDto,
  type PaymentOutcome,
  type PaymentResponse,
  type PaymentStatus,
} from '@orders/shared';
import { type Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { DomainError } from '../http/domain-error.js';
import { PRISMA } from '../infra/tokens.js';
import { renderOrderConfirmation } from '../notifications/domain/render-confirmation.js';
import { EmailScheduler } from '../notifications/email.queue.js';
import { TRANSACTION_OPTIONS, withTransactionRetry } from '../prisma/transaction.js';
import { byProductIdForLocking } from './domain/lock-order.js';
import { paymentRejection, transition } from './domain/state-machine.js';
import { OrderExpirationScheduler } from './order-expiration.queue.js';
import { ORDER_DETAIL_INCLUDE, toOrderDto } from './order-mapper.js';

type Tx = Prisma.TransactionClient;

interface LockedOrder {
  id: string;
  paymentStatus: PaymentStatus;
  couponId: string | null;
  customerId: string;
  expiresAt: Date;
  /** `expiresAt <= lockedAt` (spec §8 "Time"). */
  isDue: boolean;
  /** DB clock read once the row lock is held; every timestamp the transition writes uses it. */
  lockedAt: Date;
}

export type ExpireResult =
  { outcome: 'expired' } | { outcome: 'noop' } | { outcome: 'not-due'; expiresAt: Date };

type PaymentTxResult =
  | { kind: 'not-found' }
  | { kind: 'rejected'; code: 'ORDER_NOT_PAYABLE' | 'ORDER_EXPIRED' }
  | { kind: 'expired-now' }
  | { kind: 'recorded'; attemptId: string; notificationId: string | null };

const PAYMENT_FAILURE_REASON = 'Simulated payment failure';

const orderNotFound = () => new DomainError('ORDER_NOT_FOUND', 'Order not found');

/**
 * Spec §5 transitions. Each runs in one transaction that locks the order row first, then products
 * (ascending id), coupon and customer (spec §8 global lock order), so concurrent transitions serialise on
 * the order row and a replay finds the order outside the event's source states (R-IDM-2).
 */
@Injectable()
export class OrderTransitionsService {
  private readonly logger = new Logger(OrderTransitionsService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(EmailScheduler) private readonly email: EmailScheduler,
    @Inject(OrderExpirationScheduler) private readonly expiration: OrderExpirationScheduler,
  ) {}

  /** R-PAY-1/2/4/5, R-EML-4. */
  async pay(orderId: string, outcome: PaymentOutcome): Promise<PaymentResponse> {
    const result = await this.inTransaction((tx) => this.payInTx(tx, orderId, outcome));

    switch (result.kind) {
      case 'not-found':
        throw orderNotFound();
      case 'rejected':
        throw new DomainError(result.code, messageFor(result.code));
      case 'expired-now':
        // R-PAY-4: the expiry is committed; only now report the error.
        throw new DomainError('ORDER_EXPIRED', messageFor('ORDER_EXPIRED'));
      case 'recorded':
        break;
    }

    if (result.notificationId !== null) await this.afterPaid(orderId, result.notificationId);

    const order = await this.load(orderId);
    const attempt = order.paymentAttempts.find((a) => a.id === result.attemptId);
    if (!attempt) throw new Error(`Payment attempt ${result.attemptId} missing after commit`);
    return { attempt, order };
  }

  /** R-REF-1/2, R-STK-3, R-CPN-8, R-PAY-7 (customer counters are not touched). */
  async refund(orderId: string): Promise<OrderDto> {
    await this.inTransaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId);
      if (!order) throw orderNotFound();
      const target = transition('REFUND', order.paymentStatus);
      if (!target) throw new DomainError('ORDER_NOT_REFUNDABLE', 'Only paid orders can be refunded');

      await this.restoreStock(tx, order.id);
      if (order.couponId) await this.moveCoupon(tx, order.couponId, 'redeemed', 'available');
      await tx.order.update({ where: { id: order.id }, data: { ...target, refundedAt: order.lockedAt } });
    });
    return this.load(orderId);
  }

  /** Spec §7 expiration processor and reconcile sweep; idempotent, never throws for a state mismatch. */
  async expireOrder(orderId: string): Promise<ExpireResult> {
    return this.inTransaction(async (tx): Promise<ExpireResult> => {
      const order = await this.lockOrder(tx, orderId);
      if (!order || !transition('EXPIRE', order.paymentStatus)) return { outcome: 'noop' };
      if (!order.isDue) return { outcome: 'not-due', expiresAt: order.expiresAt };
      await this.applyExpire(tx, order);
      return { outcome: 'expired' };
    });
  }

  private async payInTx(tx: Tx, orderId: string, outcome: PaymentOutcome): Promise<PaymentTxResult> {
    const order = await this.lockOrder(tx, orderId);
    if (!order) return { kind: 'not-found' };
    const rejection = paymentRejection(order.paymentStatus);
    if (rejection) return { kind: 'rejected', code: rejection };
    if (order.isDue) {
      await this.applyExpire(tx, order);
      return { kind: 'expired-now' };
    }

    if (outcome === 'failed') {
      const target = transition('PAYMENT_FAILED', order.paymentStatus)!;
      await tx.order.update({ where: { id: order.id }, data: target });
      const attempt = await tx.paymentAttempt.create({
        data: {
          orderId: order.id,
          outcome,
          failureReason: PAYMENT_FAILURE_REASON,
          createdAt: order.lockedAt,
        },
        select: { id: true },
      });
      return { kind: 'recorded', attemptId: attempt.id, notificationId: null };
    }

    const target = transition('PAYMENT_SUCCEEDED', order.paymentStatus)!;
    const paid = await tx.order.update({
      where: { id: order.id },
      data: { ...target, paidAt: order.lockedAt },
      include: { items: { orderBy: { productId: 'asc' } }, customer: { select: { name: true } } },
    });
    if (order.couponId) await this.moveCoupon(tx, order.couponId, 'reserved', 'redeemed');
    await tx.customer.update({
      where: { id: order.customerId },
      data: { completedOrdersCount: { increment: 1 } },
    });
    const attempt = await tx.paymentAttempt.create({
      data: { orderId: order.id, outcome, createdAt: order.lockedAt },
      select: { id: true },
    });
    // R-EML-4: the outbox row commits with the payment, so a crash before enqueue cannot lose the email.
    const { subject, body } = renderOrderConfirmation({
      ...paid,
      customerName: paid.customer.name,
      lines: paid.items,
    });
    const notification = await tx.emailNotificationLog.create({
      data: { orderId: order.id, type: 'order_confirmation', recipient: paid.customerEmail, subject, body },
      select: { id: true },
    });
    return { kind: 'recorded', attemptId: attempt.id, notificationId: notification.id };
  }

  /** After commit only. Failures are logged: the outbox sweep re-enqueues, and an expiry job no-ops. */
  private async afterPaid(orderId: string, notificationId: string): Promise<void> {
    await Promise.all([
      this.email.schedule(notificationId).catch((error: unknown) => {
        this.logger.error(`Failed to enqueue email-${notificationId}; the outbox sweep will retry`, error);
      }),
      this.expiration.cancel(orderId).catch((error: unknown) => {
        this.logger.warn(`Could not remove expire-${orderId} (it will no-op): ${String(error)}`);
      }),
    ]);
  }

  /** EXPIRE side effects (spec §5): stock restored, coupon reserved → available, abandonedOrdersCount + 1. */
  private async applyExpire(tx: Tx, order: LockedOrder): Promise<void> {
    const target = transition('EXPIRE', order.paymentStatus);
    if (!target) throw new Error(`EXPIRE is not allowed from ${order.paymentStatus}`);
    await this.restoreStock(tx, order.id);
    if (order.couponId) await this.moveCoupon(tx, order.couponId, 'reserved', 'available');
    await tx.customer.update({
      where: { id: order.customerId },
      data: { abandonedOrdersCount: { increment: 1 } },
    });
    await tx.order.update({ where: { id: order.id }, data: { ...target, expiredAt: order.lockedAt } });
  }

  /** R-STK-3: one row at a time in the shared lock order (same as creation), so they cannot deadlock. */
  private async restoreStock(tx: Tx, orderId: string): Promise<void> {
    const items = await tx.orderItem.findMany({
      where: { orderId },
      select: { productId: true, quantity: true },
    });
    items.sort(byProductIdForLocking);
    for (const item of items) {
      await tx.product.update({
        where: { id: item.productId },
        data: { inStock: { increment: item.quantity } },
      });
    }
  }

  /** R-CPN-8 compare-and-set; the order row lock makes a mismatch an invariant violation, not a race. */
  private async moveCoupon(
    tx: Tx,
    couponId: string,
    from: 'reserved' | 'redeemed',
    to: 'available' | 'redeemed',
  ): Promise<void> {
    const { count } = await tx.discountCoupon.updateMany({
      where: { id: couponId, status: from },
      data: { status: to },
    });
    if (count !== 1) throw new Error(`Coupon ${couponId} was not ${from}; refusing to move it to ${to}`);
  }

  private async lockOrder(tx: Tx, orderId: string): Promise<LockedOrder | null> {
    const [row] = await tx.$queryRaw<Omit<LockedOrder, 'lockedAt' | 'isDue'>[]>`
      SELECT id, "paymentStatus"::text AS "paymentStatus", "couponId", "customerId", "expiresAt"
      FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    if (!row) return null;
    // Separate statement: guaranteed to run after the lock wait, unlike an expression in the locking SELECT.
    const [clock] = await tx.$queryRaw<{ lockedAt: Date; isDue: boolean }[]>`
      SELECT t AS "lockedAt", ${row.expiresAt}::timestamptz <= t AS "isDue" FROM clock_timestamp() AS t`;
    if (!clock) throw new Error('SELECT clock_timestamp() returned no row');
    return { ...row, ...clock };
  }

  private inTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withTransactionRetry(() => this.prisma.$transaction(fn, TRANSACTION_OPTIONS));
  }

  private async load(orderId: string): Promise<OrderDto> {
    const row = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: ORDER_DETAIL_INCLUDE,
    });
    return toOrderDto(row);
  }
}

function messageFor(code: 'ORDER_NOT_PAYABLE' | 'ORDER_EXPIRED'): string {
  return code === 'ORDER_EXPIRED'
    ? 'The payment window for this order has closed'
    : 'This order cannot be paid in its current state';
}
