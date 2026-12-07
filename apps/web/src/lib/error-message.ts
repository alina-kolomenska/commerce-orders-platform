import { ApiError } from './api.js';

type ProductNames = ReadonlyMap<string, string>;

const record = (details: unknown): Record<string, unknown> =>
  details !== null && typeof details === 'object' ? (details as Record<string, unknown>) : {};

const text = (value: unknown, fallback: string): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;

const names = (ids: unknown, productNames: ProductNames): string =>
  Array.isArray(ids)
    ? ids
        .map((id) => {
          const key = text(id, '?');
          return productNames.get(key) ?? key;
        })
        .join(', ')
    : '';

/** Specific, human-readable text for each spec §9 error code. */
export function errorMessage(error: unknown, productNames: ProductNames = new Map()): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  const d = record(error.details);
  switch (error.code) {
    case 'CUSTOMER_NOT_FOUND':
      return 'No customer with this email. Pick one of the demo customers or check the spelling.';
    case 'INSUFFICIENT_STOCK': {
      const id = text(d.productId, '');
      const name = productNames.get(id) ?? (id || 'a product');
      return `Not enough stock for ${name}: you asked for ${text(d.requested, '?')}, only ${text(d.available, '0')} left.`;
    }
    case 'PRODUCT_NOT_FOUND':
      return `Some products no longer exist: ${names(d.productIds, productNames)}.`;
    case 'PRICE_NOT_AVAILABLE_IN_CURRENCY':
      return `Not sold in ${text(d.currency, 'your currency')}: ${names(d.productIds, productNames)}. Remove them to continue.`;
    case 'COUPON_NOT_FOUND':
      return 'This coupon does not belong to this customer.';
    case 'COUPON_EXPIRED':
      return 'This coupon has expired.';
    case 'COUPON_ALREADY_USED':
      return 'This coupon is already used by another order.';
    case 'COUPON_NOT_APPLICABLE':
      return `This coupon only applies to ${text(d.category, 'other')} products, and none are in the cart.`;
    case 'ORDER_TOO_LARGE':
      return 'This order is too large. Reduce the quantities.';
    case 'IDEMPOTENCY_KEY_REUSED':
      return 'This submission was already used for a different order. Please try again.';
    case 'ORDER_NOT_FOUND':
      return 'Order not found. It may have been placed against a different database.';
    case 'ORDER_EXPIRED':
      return 'The 10-minute payment window has closed, so this order expired and its stock and coupon were released.';
    case 'ORDER_NOT_PAYABLE':
      return 'This order can no longer be paid (it is already paid or refunded).';
    case 'ORDER_NOT_REFUNDABLE':
      return 'Only paid orders can be refunded.';
    case 'VALIDATION_ERROR':
      return 'Some fields are invalid. Check the email and quantities.';
    case 'NETWORK_ERROR':
      return error.message;
    default:
      return error.message || 'Something went wrong. Please try again.';
  }
}

/** A 4xx (bad id, missing order) answers the same on retry; network and server errors may not. */
export const isRetryable = (error: unknown): boolean =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500);
