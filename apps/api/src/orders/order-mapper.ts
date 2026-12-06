import { type Order as OrderDto } from '@orders/shared';
import { type Prisma } from '../generated/prisma/client.js';
import { allowedActions } from './domain/allowed-actions.js';

export const ORDER_DETAIL_INCLUDE = {
  customer: { select: { id: true, name: true, email: true } },
  items: { orderBy: { productId: 'asc' } },
  paymentAttempts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  notifications: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} as const satisfies Prisma.OrderInclude;

export type OrderDetailRow = Prisma.OrderGetPayload<{ include: typeof ORDER_DETAIL_INCLUDE }>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Builds the spec §9 `Order` response from the DB row; never returns the raw entity. */
export function toOrderDto(row: OrderDetailRow, now: Date = new Date()): OrderDto {
  return {
    id: row.id,
    customer: row.customer,
    currency: row.currency,
    deliveryCountry: row.deliveryCountry,
    vatRateBps: row.vatRateBps,
    coupon:
      row.couponCode !== null && row.discountPercentage !== null
        ? { code: row.couponCode, discountPercentage: row.discountPercentage, category: row.couponCategory }
        : null,
    subtotalMinor: row.subtotalMinor,
    discountMinor: row.discountMinor,
    netMinor: row.netMinor,
    vatMinor: row.vatMinor,
    totalMinor: row.totalMinor,
    lines: row.items.map((i) => ({
      productId: i.productId,
      productName: i.productName,
      category: i.category,
      quantity: i.quantity,
      unitPriceMinor: i.unitPriceMinor,
      subtotalMinor: i.subtotalMinor,
      discountMinor: i.discountMinor,
      netMinor: i.netMinor,
      vatMinor: i.vatMinor,
      totalMinor: i.totalMinor,
    })),
    orderStatus: row.orderStatus,
    paymentStatus: row.paymentStatus,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    paidAt: iso(row.paidAt),
    expiredAt: iso(row.expiredAt),
    refundedAt: iso(row.refundedAt),
    allowedActions: allowedActions(row, now),
    paymentAttempts: row.paymentAttempts.map((a) => ({
      id: a.id,
      outcome: a.outcome,
      failureReason: a.failureReason,
      createdAt: a.createdAt.toISOString(),
    })),
    notifications: row.notifications.map((n) => ({
      id: n.id,
      type: n.type,
      status: n.status,
      attemptCount: n.attemptCount,
      lastError: n.lastError,
      sentAt: iso(n.sentAt),
      subject: n.subject,
      body: n.body,
    })),
  };
}
