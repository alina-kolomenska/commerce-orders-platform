// Mirrors the existing system's export format (spec §2), so official data can replace the fixtures unchanged.
import { Category, Country, Currency, Minor } from '@orders/shared';
import { z } from 'zod';

const SeedCoupon = z.object({
  code: z.string().trim().toUpperCase().min(1).max(64), // R-CPN-2
  expired: z.boolean(),
  discountPercentage: z.int().min(1).max(100), // R-CPN-7
  category: Category,
});

const SeedCustomer = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: z.string().trim().toLowerCase().pipe(z.email()), // R-CUS-1
  deliveryCountry: Country, // R-CUS-4
  orderCurrency: Currency,
  completedOrdersCount: z.int().nonnegative().max(2_147_483_647), // PostgreSQL integer
  abandonedOrdersCount: z.int().nonnegative().max(2_147_483_647),
  discountCoupons: z
    .array(SeedCoupon)
    .refine((c) => new Set(c.map((x) => x.code)).size === c.length, 'Duplicate coupon code'),
});

const SeedProduct = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    shortDescription: z.string(),
    inStock: z.int().min(-2_147_483_648).max(2_147_483_647), // may be negative (R-STK-2)
    allowSellingWhenOutOfStock: z.boolean(),
    category: Category,
    priceList: z
      .object({ gbpMinor: Minor.optional(), eurMinor: Minor.optional() })
      .refine((p) => p.gbpMinor !== undefined || p.eurMinor !== undefined, 'At least one price is required'),
  })
  // Mirrors the DB check Product_no_oversell_check: negative stock (backorders) only when allowed (R-STK-2).
  .refine((p) => p.inStock >= 0 || p.allowSellingWhenOutOfStock, {
    message: 'inStock may be negative only when allowSellingWhenOutOfStock is true',
    path: ['inStock'],
  });

const uniqueBy =
  <T>(key: (item: T) => string, label: string) =>
  (items: T[], ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    for (const item of items) {
      const k = key(item);
      if (seen.has(k)) ctx.addIssue({ code: 'custom', message: `Duplicate ${label}: ${k}` });
      seen.add(k);
    }
  };

export const SeedCustomers = z
  .array(SeedCustomer)
  .superRefine(uniqueBy((c) => c.id, 'customer id'))
  .superRefine(uniqueBy((c) => c.email, 'customer email'));
export type SeedCustomer = z.infer<typeof SeedCustomer>;

export const SeedProducts = z.array(SeedProduct).superRefine(uniqueBy((p) => p.id, 'product id'));
export type SeedProduct = z.infer<typeof SeedProduct>;

/** Fixtures that would disable backorders on products whose live stock is negative. */
export function findOversellConflicts(
  fixtures: readonly SeedProduct[],
  liveStock: ReadonlyMap<string, number>,
): { productId: string; inStock: number }[] {
  return fixtures.flatMap((p) => {
    const inStock = liveStock.get(p.id);
    return inStock !== undefined && inStock < 0 && !p.allowSellingWhenOutOfStock
      ? [{ productId: p.id, inStock }]
      : [];
  });
}
