/**
 * Spec §8: every transaction that touches several products locks them one row at a time in this order
 * (JS code-unit order). The DB collation (en_US.utf8) orders ids differently, so never lock products with
 * a multi-row `ORDER BY id … FOR UPDATE` without `COLLATE "C"`.
 */
export function byProductIdForLocking(a: { productId: string }, b: { productId: string }): number {
  return a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0;
}
