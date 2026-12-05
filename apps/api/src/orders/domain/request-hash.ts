import { createHash } from 'node:crypto';
import { type CreateOrderRequest } from '@orders/shared';

/** R-IDM-1: sha256 of the normalised (already Zod-parsed) body; line order does not matter. */
export function requestHash(request: CreateOrderRequest): string {
  const items = [...request.items]
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0))
    .map((i) => [i.productId, i.quantity]);
  const normalised = JSON.stringify([request.email, items, request.couponCode ?? null]);
  return createHash('sha256').update(normalised).digest('hex');
}
