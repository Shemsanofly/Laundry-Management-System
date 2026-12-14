import { dateInputToIso, formatBytes, toDateInput } from './platform-ui';
import { slugify } from './tenants-page';

describe('formatBytes', () => {
  it('uses binary units with one decimal above bytes', () => {
    expect(formatBytes(0, 'en')).toBe('0 B');
    expect(formatBytes(1023, 'en')).toBe('1,023 B');
    expect(formatBytes(1536, 'en')).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 3, 'en')).toBe('5 GB');
  });
});

describe('slugify', () => {
  it('makes a workspace address from a laundry name', () => {
    expect(slugify('Zanzibar Linen & Co.')).toBe('zanzibar-linen-co');
    expect(slugify('  Dobi ya Mama Ñaña  ')).toBe('dobi-ya-mama-nana');
    expect(slugify('x'.repeat(50))).toHaveLength(40);
  });
});

describe('date inputs', () => {
  it('round-trips a local calendar date', () => {
    expect(toDateInput(new Date(dateInputToIso('2026-03-01')))).toBe('2026-03-01');
  });
});
