import { z } from 'zod';

/** Error codes from spec §9. */
export const ErrorCode = z.enum([
  'VALIDATION_ERROR',
  'IDEMPOTENCY_KEY_REQUIRED',
  'ORDER_NOT_FOUND',
  'NOTIFICATION_NOT_FOUND',
  'ROUTE_NOT_FOUND',
  'CUSTOMER_NOT_FOUND',
  'INSUFFICIENT_STOCK',
  'COUPON_ALREADY_USED',
  'ORDER_NOT_PAYABLE',
  'ORDER_EXPIRED',
  'ORDER_NOT_REFUNDABLE',
  'IDEMPOTENCY_KEY_REUSED',
  'NOTIFICATION_NOT_RETRYABLE',
  'PRODUCT_NOT_FOUND',
  'PRICE_NOT_AVAILABLE_IN_CURRENCY',
  'COUPON_NOT_FOUND',
  'COUPON_EXPIRED',
  'COUPON_NOT_APPLICABLE',
  'ORDER_TOO_LARGE',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorResponse = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;
