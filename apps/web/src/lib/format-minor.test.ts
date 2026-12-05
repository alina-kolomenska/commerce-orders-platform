import { describe, expect, it } from 'vitest';
import { formatMinor } from './format-minor.js';

describe('formatMinor', () => {
  it('formats GBP minor units as pounds', () => {
    expect(formatMinor(26397, 'GBP')).toBe('£263.97');
  });

  it('formats EUR minor units as euros', () => {
    expect(formatMinor(1292, 'EUR')).toBe('€12.92');
  });

  it('formats zero and single pence', () => {
    expect(formatMinor(0, 'GBP')).toBe('£0.00');
    expect(formatMinor(5, 'EUR')).toBe('€0.05');
  });

  it('formats the largest storable amount exactly (no float rounding)', () => {
    expect(formatMinor(2_147_483_647, 'GBP')).toBe('£21,474,836.47');
  });
});
