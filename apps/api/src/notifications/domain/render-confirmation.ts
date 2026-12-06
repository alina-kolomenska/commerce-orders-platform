import { type Country, type Currency } from '@orders/shared';

const SYMBOL: Record<Currency, string> = { GBP: '£', EUR: '€' };

/** Display-only: integer minor units → "£1,234.56" by string slicing, so no float ever touches money. */
export function formatMinorText(amountMinor: number, currency: Currency): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new RangeError(`Expected non-negative integer minor units, got ${amountMinor}`);
  }
  const digits = String(amountMinor).padStart(3, '0');
  const major = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${SYMBOL[currency]}${major}.${digits.slice(-2)}`;
}

/** 2000 → "20%", 1250 → "12.5%". */
export function formatBps(bps: number): string {
  const digits = String(bps).padStart(3, '0');
  const fraction = digits.slice(-2).replace(/0+$/, '');
  return `${digits.slice(0, -2)}${fraction ? `.${fraction}` : ''}%`;
}

export interface ConfirmationInput {
  id: string;
  customerName: string;
  currency: Currency;
  deliveryCountry: Country;
  vatRateBps: number;
  couponCode: string | null;
  discountPercentage: number | null;
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  vatMinor: number;
  totalMinor: number;
  lines: { productName: string; quantity: number; unitPriceMinor: number; totalMinor: number }[];
}

/** R-EML-1/R-EML-6: rendered once at payment time and stored on the outbox row. */
export function renderOrderConfirmation(order: ConfirmationInput): { subject: string; body: string } {
  const money = (minor: number) => formatMinorText(minor, order.currency);
  const lines = order.lines.map(
    (l) => `  ${l.quantity} × ${l.productName} @ ${money(l.unitPriceMinor)} = ${money(l.totalMinor)}`,
  );
  const discount =
    order.couponCode !== null && order.discountPercentage !== null
      ? [`Discount (${order.couponCode}, ${order.discountPercentage}%): -${money(order.discountMinor)}`]
      : [];
  const body = [
    `Hi ${order.customerName},`,
    '',
    `Thank you for your order ${order.id}. Your payment was successful.`,
    '',
    'Items (line totals incl. VAT):',
    ...lines,
    '',
    `Subtotal (excl. VAT): ${money(order.subtotalMinor)}`,
    ...discount,
    `Net: ${money(order.netMinor)}`,
    `VAT (${formatBps(order.vatRateBps)}, ${order.deliveryCountry}): ${money(order.vatMinor)}`,
    `Total paid (${order.currency}): ${money(order.totalMinor)}`,
  ].join('\n');
  return { subject: `Order confirmed: ${order.id.slice(0, 8)}`, body };
}
