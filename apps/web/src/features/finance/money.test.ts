import { describe, expect, it } from 'vitest';
import { lineAmountMinor, taxMinor } from './money';

describe('quotation arithmetic', () => {
  it('multiplies quantities with up to three decimals by prices in cents', () => {
    expect(lineAmountMinor('400', '1200')).toBe(48_000_000);
    expect(lineAmountMinor('120.5', '2500')).toBe(30_125_000);
    expect(lineAmountMinor('0.333', '0.05')).toBe(2); // 1.665 cents rounds half up
    // 1,000,000.001 × 9,999,999.99: the intermediate product passes 2^53, the result does not.
    expect(lineAmountMinor('1000000.001', '9999999.99')).toBe(1_000_000_000_000_000);
  });

  it('rejects input the API would reject', () => {
    expect(lineAmountMinor('', '10')).toBeNull();
    expect(lineAmountMinor('1.2345', '10')).toBeNull();
    expect(lineAmountMinor('2', '10.001')).toBeNull();
  });

  it('works out VAT like the API', () => {
    expect(taxMinor(83_125_000, '18.00')).toBe(14_962_500);
    expect(taxMinor(250, '18')).toBe(45);
    expect(taxMinor(1, '50')).toBe(1); // 0.5 cent rounds up
    expect(taxMinor(1000, '0')).toBe(0);
  });
});
