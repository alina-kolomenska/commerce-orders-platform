import { type CreateOrderRequest, type OrderQuote, type ProductCategory } from '@orders/shared';
import { type Customer, type DiscountCoupon, type Prisma } from '../generated/prisma/client.js';
import { DomainError } from '../http/domain-error.js';
import { calculateOrderTotals, couponAppliesTo, type PricedOrder, VAT_RATE_BPS } from './domain/pricing.js';

type Db = Pick<Prisma.TransactionClient, 'product' | 'discountCoupon'>;

export interface QuoteLine {
  productId: string;
  productName: string;
  category: ProductCategory | null;
  unitPriceMinor: number;
  quantity: number;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
}

export interface Quote {
  customer: Customer;
  coupon: DiscountCoupon | null;
  vatRateBps: number;
  priced: PricedOrder<QuoteLine>;
}

/** R-CUS-1/2: emails are stored lower-cased; the request schema already trimmed and lower-cased it. */
export async function findCustomer(
  db: Pick<Prisma.TransactionClient, 'customer'>,
  email: string,
): Promise<Customer> {
  const customer = await db.customer.findUnique({ where: { email } });
  if (!customer) throw new DomainError('CUSTOMER_NOT_FOUND', 'No customer with this email');
  return customer;
}

/**
 * R-CPN-1..5: the ordering customer's coupon, unexpired and matching at least one line. Availability is checked
 * later (creation: step-4 CAS; preview: assertCouponAvailableForPreview) so both report stock errors first (§8).
 */
async function findEligibleCoupon(
  db: Db,
  customer: Customer,
  code: string | undefined,
  categories: (ProductCategory | null)[],
): Promise<DiscountCoupon | null> {
  if (code === undefined) return null;
  const coupon = await db.discountCoupon.findUnique({
    where: { customerId_code: { customerId: customer.id, code } },
  });
  if (!coupon) throw new DomainError('COUPON_NOT_FOUND', 'Coupon not found for this customer', { code });
  if (coupon.expired) throw new DomainError('COUPON_EXPIRED', 'Coupon has expired', { code });
  if (!categories.some((category) => couponAppliesTo(coupon, category))) {
    throw new DomainError('COUPON_NOT_APPLICABLE', 'Coupon does not apply to any product in the order', {
      code,
      category: coupon.category,
    });
  }
  return coupon;
}

/** Spec §8 step 1: plain reads, validation (R-ORD-3, R-CUR-1, R-CPN-*) and pricing (§4). Reserves nothing. */
export async function buildQuote(db: Db, customer: Customer, request: CreateOrderRequest): Promise<Quote> {
  const ids = request.items.map((i) => i.productId);
  const products = new Map((await db.product.findMany({ where: { id: { in: ids } } })).map((p) => [p.id, p]));

  const missing = ids.filter((id) => !products.has(id));
  if (missing.length > 0) {
    throw new DomainError('PRODUCT_NOT_FOUND', 'Some products do not exist', { productIds: missing });
  }

  const priceOf = (id: string) => {
    const p = products.get(id)!;
    return customer.orderCurrency === 'GBP' ? p.priceGbpMinor : p.priceEurMinor;
  };
  const unpriced = ids.filter((id) => priceOf(id) === null);
  if (unpriced.length > 0) {
    throw new DomainError(
      'PRICE_NOT_AVAILABLE_IN_CURRENCY',
      `Some products are not sold in ${customer.orderCurrency}`,
      { currency: customer.orderCurrency, productIds: unpriced },
    );
  }

  const lines: QuoteLine[] = request.items.map(({ productId, quantity }) => {
    const p = products.get(productId)!;
    return {
      productId,
      productName: p.name,
      category: p.category,
      unitPriceMinor: priceOf(productId)!,
      quantity,
      inStock: p.inStock,
      allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
    };
  });

  const coupon = await findEligibleCoupon(
    db,
    customer,
    request.couponCode,
    lines.map((l) => l.category),
  );
  const vatRateBps = VAT_RATE_BPS[customer.deliveryCountry];
  const priced = calculateOrderTotals({ lines, vatRateBps, coupon });
  return { customer, coupon, vatRateBps, priced };
}

/** Preview only (spec §9): non-locking stock check; creation re-checks atomically (R-STK-1). */
export function assertStockForPreview(quote: Quote): void {
  const short = quote.priced.lines.find((l) => !l.allowSellingWhenOutOfStock && l.inStock < l.quantity);
  if (short) throw insufficientStock(short.productId, short.quantity, short.inStock);
}

/** Preview only (R-CPN-3): reserved/redeemed coupons, checked after stock to match creation's order. */
export function assertCouponAvailableForPreview(quote: Quote): void {
  if (quote.coupon && quote.coupon.status !== 'available') throw couponAlreadyUsed(quote.coupon.code);
}

export function couponAlreadyUsed(code: string): DomainError {
  return new DomainError('COUPON_ALREADY_USED', 'Coupon is already used by another order', { code });
}

export function insufficientStock(productId: string, requested: number, available: number): DomainError {
  return new DomainError('INSUFFICIENT_STOCK', 'Not enough stock for a product', {
    productId,
    requested,
    available: Math.max(0, available),
  });
}

export function toQuoteDto(quote: Quote): OrderQuote {
  const { customer, coupon, vatRateBps, priced } = quote;
  return {
    currency: customer.orderCurrency,
    deliveryCountry: customer.deliveryCountry,
    vatRateBps,
    coupon: coupon && {
      code: coupon.code,
      discountPercentage: coupon.discountPercentage,
      category: coupon.category,
    },
    ...priced.totals,
    lines: priced.lines.map((l) => ({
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
  };
}
