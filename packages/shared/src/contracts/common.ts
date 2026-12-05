import { z } from 'zod';

export const Currency = z.enum(['GBP', 'EUR']);
export type Currency = z.infer<typeof Currency>;

export const Country = z.enum(['GB', 'IE']);
export type Country = z.infer<typeof Country>;

export const ProductCategory = z.enum(['furniture', 'electronics']);
export type ProductCategory = z.infer<typeof ProductCategory>;

export const Category = ProductCategory.nullable();
export type Category = z.infer<typeof Category>;

/** Non-negative integer minor units that fit a PostgreSQL `integer` (R-ORD-5). */
export const Minor = z.int().nonnegative().max(2_147_483_647);
