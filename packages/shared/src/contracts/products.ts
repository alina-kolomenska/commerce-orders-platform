import { z } from 'zod';
import { Category, Currency, Minor } from './common.js';

export const ProductsQuery = z.object({ currency: Currency });
export type ProductsQuery = z.infer<typeof ProductsQuery>;

export const Product = z.object({
  id: z.string(),
  name: z.string(),
  shortDescription: z.string(),
  /** May be negative for backorders (R-STK-2). */
  inStock: z.int(),
  allowSellingWhenOutOfStock: z.boolean(),
  category: Category,
  priceList: z.object({ gbpMinor: Minor.nullable(), eurMinor: Minor.nullable() }),
  /** Price excl. VAT in the requested currency, or `null` if not sold in it (R-CUR-2). */
  priceMinor: Minor.nullable(),
});
export type Product = z.infer<typeof Product>;
