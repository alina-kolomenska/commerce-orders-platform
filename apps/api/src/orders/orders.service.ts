import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type CreateOrderRequest,
  type ListOrdersQuery,
  type ListOrdersResponse,
  type Order as OrderDto,
  type OrderQuote,
} from '@orders/shared';
import { type AppConfig } from '../config/config.js';
import { type Customer, type Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { DomainError } from '../http/domain-error.js';
import { validationExceptionFactory } from '../http/validation.js';
import { CONFIG, PRISMA } from '../infra/tokens.js';
import { isUniqueViolation, TRANSACTION_OPTIONS, withTransactionRetry } from '../prisma/transaction.js';
import { byProductIdForLocking } from './domain/lock-order.js';
import { requestHash } from './domain/request-hash.js';
import { decodeOrderCursor, encodeOrderCursor } from './order-cursor.js';
import { OrderExpirationScheduler } from './order-expiration.queue.js';
import { ORDER_DETAIL_INCLUDE, toOrderDto } from './order-mapper.js';
import {
  assertCouponAvailableForPreview,
  assertStockForPreview,
  buildQuote,
  couponAlreadyUsed,
  findCustomer,
  insufficientStock,
  toQuoteDto,
} from './order-quote.js';

export interface CreateOrderResult {
  order: OrderDto;
  /** True when an earlier request with the same Idempotency-Key created the order (R-IDM-1 → 200). */
  replayed: boolean;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(OrderExpirationScheduler) private readonly expiration: OrderExpirationScheduler,
  ) {}

  /** R-MGT-2. */
  async get(id: string): Promise<OrderDto> {
    const row = await this.prisma.order.findUnique({ where: { id }, include: ORDER_DETAIL_INCLUDE });
    if (!row) throw new DomainError('ORDER_NOT_FOUND', 'Order not found');
    return toOrderDto(row);
  }

  /** R-MGT-1: newest first, keyset-paginated on (createdAt, id) to match the list index. */
  async list(query: ListOrdersQuery): Promise<ListOrdersResponse> {
    const cursor = query.cursor === undefined ? undefined : decodeOrderCursor(query.cursor);
    if (cursor === null) {
      throw validationExceptionFactory([{ message: 'Invalid cursor', path: ['cursor'] }]);
    }
    const where: Prisma.OrderWhereInput = {
      ...(query.email !== undefined && { customerEmail: { contains: escapeLike(query.email) } }),
      paymentStatus: query.paymentStatus,
      ...(cursor && {
        OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
      }),
    };
    const rows = await this.prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: { _count: { select: { items: true } } },
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((o) => ({
        id: o.id,
        customerEmail: o.customerEmail,
        currency: o.currency,
        totalMinor: o.totalMinor,
        orderStatus: o.orderStatus,
        paymentStatus: o.paymentStatus,
        createdAt: o.createdAt.toISOString(),
        expiresAt: o.expiresAt.toISOString(),
        itemCount: o._count.items,
      })),
      nextCursor: rows.length > query.limit && last ? encodeOrderCursor(last) : null,
    };
  }

  /** Spec §9: the same validation and pricing as creation, with no reservation or side effects. */
  async preview(request: CreateOrderRequest): Promise<OrderQuote> {
    const customer = await findCustomer(this.prisma, request.email);
    const quote = await buildQuote(this.prisma, customer, request);
    assertStockForPreview(quote);
    assertCouponAvailableForPreview(quote);
    return toQuoteDto(quote);
  }

  /** Spec §8 "Create order". */
  async create(request: CreateOrderRequest, idempotencyKey: string): Promise<CreateOrderResult> {
    const hash = requestHash(request);
    // Step 0, outside any transaction: resolve the customer, then answer replays before reserving anything.
    const customer = await findCustomer(this.prisma, request.email);
    const existing = await this.findReplay(customer.id, idempotencyKey, hash);
    if (existing) return { order: existing, replayed: true };

    let orderId: string;
    let expiresAt: Date;
    try {
      ({ orderId, expiresAt } = await withTransactionRetry(() =>
        this.prisma.$transaction(
          (tx) => this.reserve(tx, customer, request, idempotencyKey, hash),
          TRANSACTION_OPTIONS,
        ),
      ));
    } catch (error) {
      // Step 2: a concurrent request with the same key committed first; re-read outside the aborted transaction.
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.findReplay(customer.id, idempotencyKey, hash);
      if (!winner) throw error;
      return { order: winner, replayed: true };
    }

    // After commit only; if Redis is down the order stays valid and the reconcile sweep (spec §7) expires it.
    await this.expiration.schedule(orderId, expiresAt).catch((error: unknown) => {
      this.logger.error(`Failed to enqueue expire-${orderId}; the reconcile sweep will expire it`, error);
    });

    const row = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: ORDER_DETAIL_INCLUDE,
    });
    return { order: toOrderDto(row), replayed: false };
  }

  private async findReplay(
    customerId: string,
    idempotencyKey: string,
    hash: string,
  ): Promise<OrderDto | null> {
    const row = await this.prisma.order.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
      include: ORDER_DETAIL_INCLUDE,
    });
    if (!row) return null;
    if (row.requestHash !== hash) {
      throw new DomainError(
        'IDEMPOTENCY_KEY_REUSED',
        'Idempotency-Key was already used with a different request',
      );
    }
    return toOrderDto(row);
  }

  /** Steps 1–5 in one transaction; lock order: new order row → products (ascending id) → coupon. */
  private async reserve(
    tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0],
    customer: Customer,
    request: CreateOrderRequest,
    idempotencyKey: string,
    hash: string,
  ): Promise<{ orderId: string; expiresAt: Date }> {
    const quote = await buildQuote(tx, customer, request);
    const { coupon, priced, vatRateBps } = quote;

    // Database time, so instances with skewed clocks agree on expiry (spec §8 "Time").
    const [clock] = await tx.$queryRaw<{ now: Date; expiresAt: Date }[]>`
      SELECT now() AS "now", now() + ${this.config.ORDER_PAYMENT_TTL_MS} * interval '1 millisecond' AS "expiresAt"`;
    if (!clock) throw new Error('SELECT now() returned no row');

    // A concurrent request with the same key blocks here on the unique index and then fails with P2002.
    const order = await tx.order.create({
      data: {
        customerId: customer.id,
        customerEmail: customer.email,
        idempotencyKey,
        requestHash: hash,
        deliveryCountry: customer.deliveryCountry,
        currency: customer.orderCurrency,
        vatRateBps,
        couponId: coupon?.id ?? null,
        couponCode: coupon?.code ?? null,
        discountPercentage: coupon?.discountPercentage ?? null,
        couponCategory: coupon?.category ?? null,
        ...priced.totals,
        expiresAt: clock.expiresAt,
        createdAt: clock.now,
      },
      select: { id: true },
    });

    // R-STK-1/4: compare-and-set decrements in ascending productId, so concurrent orders cannot deadlock.
    const byProductId = [...priced.lines].sort(byProductIdForLocking);
    for (const line of byProductId) {
      const { count } = await tx.product.updateMany({
        where: {
          id: line.productId,
          OR: [{ inStock: { gte: line.quantity } }, { allowSellingWhenOutOfStock: true }],
        },
        data: { inStock: { decrement: line.quantity } },
      });
      if (count === 0) {
        const current = await tx.product.findUniqueOrThrow({
          where: { id: line.productId },
          select: { inStock: true },
        });
        throw insufficientStock(line.productId, line.quantity, current.inStock);
      }
    }

    // R-CPN-8: available → reserved, only if no concurrent order took it first.
    if (coupon) {
      const { count } = await tx.discountCoupon.updateMany({
        where: { id: coupon.id, status: 'available', expired: false },
        data: { status: 'reserved' },
      });
      if (count === 0) throw couponAlreadyUsed(coupon.code);
    }

    await tx.orderItem.createMany({
      data: priced.lines.map((l) => ({
        orderId: order.id,
        productId: l.productId,
        productName: l.productName,
        category: l.category,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        subtotalMinor: l.subtotalMinor,
        discountMinor: l.discountMinor,
        netMinor: l.netMinor,
        vatMinor: l.vatMinor,
        totalMinor: l.totalMinor,
      })),
    });

    return { orderId: order.id, expiresAt: clock.expiresAt };
  }
}

/** R-MGT-1: Prisma passes `contains` through to LIKE unescaped, so %, _ and backslash must match literally. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
