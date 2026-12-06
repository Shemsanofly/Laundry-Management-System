/** Document labels: every language prints the same set of labels, chosen by the user's language. */
import { describe, expect, it } from 'vitest';
import { pdfLocale, pdfText } from '../src/modules/documents/pdf-text.js';

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'function') return 'function';
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]));
  return typeof value;
}

describe('PDF document text', () => {
  it('has the same labels in English and Kiswahili', () => {
    expect(shape(pdfText('sw'))).toEqual(shape(pdfText('en')));
    expect(pdfText('sw').months).toHaveLength(12);
  });

  it('uses the profile language, then the workspace language', () => {
    expect(pdfLocale('sw', 'en')).toBe('sw');
    expect(pdfLocale('sw-TZ')).toBe('sw');
    expect(pdfLocale(null, 'sw')).toBe('sw');
    expect(pdfLocale('fr', undefined)).toBe('en');
    expect(pdfText('sw').invoice.title).toBe('ANKARA');
    expect(pdfText('sw').page(1, 2)).toBe('Ukurasa 1 wa 2');
  });
});
