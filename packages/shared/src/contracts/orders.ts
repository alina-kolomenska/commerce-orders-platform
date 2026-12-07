import { z } from 'zod';
import { Category, Country, Currency, Minor } from './common.js';

export const OrderStatus = z.enum(['pending', 'confirmed', 'cancelled', 'refunded']);
export type OrderStatus = z.infer<typeof OrderStatus>;

export const PaymentStatus = z.enum(['pending', 'failed', 'paid', 'expired', 'refunded']);
export type PaymentStatus = z.infer<typeof PaymentStatus>;

export const PaymentOutcome = z.enum(['succeeded', 'failed']);
export type PaymentOutcome = z.infer<typeof PaymentOutcome>;

export const EmailStatus = z.enum(['pending', 'retrying', 'sent', 'failed']);
export type EmailStatus = z.infer<typeof EmailStatus>;

export const OrderAction = z.enum(['pay', 'refund']);
export type OrderAction = z.infer<typeof OrderAction>;

/** R-IDM-1: `Idempotency-Key` header value. */
export const IdempotencyKey = z.uuid();

export const CreateOrderRequest = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.int().min(1).max(100) }))
    .min(1)
    .max(50)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate productId'),
  couponCode: z.string().trim().toUpperCase().min(1).max(64).optional(),
});
export type CreateOrderRequest = z.infer<typeof CreateOrderRequest>;

export const OrderLine = z.object({
  productId: z.string(),
  productName: z.string(),
  category: Category,
  quantity: z.int(),
  unitPriceMinor: Minor,
  subtotalMinor: Minor,
  discountMinor: Minor,
  netMinor: Minor,
  vatMinor: Minor,
  totalMinor: Minor,
});
export type OrderLine = z.infer<typeof OrderLine>;

export const OrderTotals = z.object({
  currency: Currency,
  deliveryCountry: Country,
  vatRateBps: z.int(),
  coupon: z.object({ code: z.string(), discountPercentage: z.int(), category: Category }).nullable(),
  subtotalMinor: Minor,
  discountMinor: Minor,
  netMinor: Minor,
  vatMinor: Minor,
  totalMinor: Minor,
});
export type OrderTotals = z.infer<typeof OrderTotals>;

export const OrderQuote = OrderTotals.extend({ lines: z.array(OrderLine) });
export type OrderQuote = z.infer<typeof OrderQuote>;

export const PaymentAttempt = z.object({
  id: z.uuid(),
  outcome: PaymentOutcome,
  failureReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type PaymentAttempt = z.infer<typeof PaymentAttempt>;

export const EmailNotification = z.object({
  id: z.uuid(),
  type: z.literal('order_confirmation'),
  status: EmailStatus,
  attemptCount: z.int(),
  lastError: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
  subject: z.string(),
  body: z.string(),
});
export type EmailNotification = z.infer<typeof EmailNotification>;

export const Order = OrderQuote.extend({
  id: z.uuid(),
  customer: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  orderStatus: OrderStatus,
  paymentStatus: PaymentStatus,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  paidAt: z.iso.datetime().nullable(),
  expiredAt: z.iso.datetime().nullable(),
  refundedAt: z.iso.datetime().nullable(),
  allowedActions: z.array(OrderAction),
  paymentAttempts: z.array(PaymentAttempt),
  notifications: z.array(EmailNotification),
});
export type Order = z.infer<typeof Order>;

export const PaymentRequest = z.object({ outcome: PaymentOutcome });
export type PaymentRequest = z.infer<typeof PaymentRequest>;

export const PaymentResponse = z.object({ attempt: PaymentAttempt, order: Order });
export type PaymentResponse = z.infer<typeof PaymentResponse>;

export const OrderSummary = z.object({
  id: z.uuid(),
  customerEmail: z.string(),
  currency: Currency,
  totalMinor: Minor,
  orderStatus: OrderStatus,
  paymentStatus: PaymentStatus,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  itemCount: z.int(),
});
export type OrderSummary = z.infer<typeof OrderSummary>;

export const ListOrdersQuery = z.object({
  // R-MGT-1: any part of the email (stored lower-case), not only a full address.
  email: z.string().trim().toLowerCase().min(1).max(254).optional(),
  paymentStatus: PaymentStatus.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListOrdersQuery = z.infer<typeof ListOrdersQuery>;

export const ListOrdersResponse = z.object({
  items: z.array(OrderSummary),
  nextCursor: z.string().nullable(),
});
export type ListOrdersResponse = z.infer<typeof ListOrdersResponse>;

/** Path parameter `:id` of `/orders/:id/...`. */
export const OrderId = z.uuid();
