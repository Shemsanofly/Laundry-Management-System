import { formatDate, formatMoney } from './format';

describe('formatters', () => {
  const s = { timezone: 'Africa/Dar_es_Salaam', locale: 'en' };
  // 21:30 UTC is already the next day in East Africa (UTC+3).
  const instant = '2026-03-04T21:30:00Z';

  it('formats dates in the workspace timezone and format', () => {
    expect(formatDate(instant, { ...s, dateFormat: 'dd/MM/yyyy' })).toBe('05/03/2026');
    expect(formatDate(instant, { ...s, dateFormat: 'yyyy-MM-dd' })).toBe('2026-03-05');
    expect(formatDate(instant, { ...s, dateFormat: 'MM/dd/yyyy' })).toBe('03/05/2026');
  });

  it('returns a dash for empty values', () => {
    expect(formatDate(null, { ...s, dateFormat: 'dd/MM/yyyy' })).toBe('—');
  });

  it('formats TZS without decimals and USD with cents', () => {
    expect(formatMoney('1500000', 'TZS', 'en')).toMatch(/1,500,000/);
    expect(formatMoney('1500000', 'TZS', 'en')).not.toMatch(/\.00/);
    expect(formatMoney('49.5', 'USD', 'en')).toMatch(/49\.50/);
  });
});
