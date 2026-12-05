import { type Currency } from '@orders/shared';

const MINOR_UNITS_PER_MAJOR = 100; // GBP and EUR both have 2 decimal places

/** Display-only conversion of integer minor units to a localised currency string. */
export function formatMinor(amountMinor: number, currency: Currency, locale = 'en-GB'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
    amountMinor / MINOR_UNITS_PER_MAJOR,
  );
}
