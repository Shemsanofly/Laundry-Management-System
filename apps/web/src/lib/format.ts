import type { DateFormat } from '@linenflow/shared';

export interface FormatSettings {
  timezone: string;
  dateFormat: DateFormat | string;
  locale: string;
}

function parts(date: Date, s: FormatSettings, withTime: boolean) {
  const fmt = new Intl.DateTimeFormat(s.locale === 'sw' ? 'sw-TZ' : 'en-GB', {
    timeZone: s.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const } : {}),
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const monthShort = new Intl.DateTimeFormat(s.locale === 'sw' ? 'sw-TZ' : 'en-GB', {
    timeZone: s.timezone,
    month: 'short',
  }).format(date);
  return { ...map, monthShort } as Record<string, string>;
}

/** Formats a date in the tenant's timezone and configured date format. */
export function formatDate(value: string | Date | null | undefined, s: FormatSettings): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  const p = parts(d, s, false);
  const day = p.day ?? '';
  switch (s.dateFormat) {
    case 'MM/dd/yyyy':
      return `${p.month}/${day}/${p.year}`;
    case 'yyyy-MM-dd':
      return `${p.year}-${p.month}-${day}`;
    case 'd MMM yyyy':
      return `${Number(day)} ${p.monthShort} ${p.year}`;
    default:
      return `${day}/${p.month}/${p.year}`;
  }
}

export function formatDateTime(value: string | Date | null | undefined, s: FormatSettings): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  const p = parts(d, s, true);
  return `${formatDate(d, s)} ${p.hour}:${p.minute}`;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

export function formatRelative(
  value: string | Date | null | undefined,
  locale: string,
  now = Date.now(),
): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  const seconds = Math.round((d.getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale === 'sw' ? 'sw' : 'en', { numeric: 'auto' });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return rtf.format(0, 'second');
}

export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'sw' ? 'sw-TZ' : 'en-US').format(value);
}

/** Money is transported as decimal strings; format without float rounding surprises. */
export function formatMoney(amount: string | number, currency: string, locale: string): string {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  return new Intl.NumberFormat(locale === 'sw' ? 'sw-TZ' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: currency === 'TZS' ? 0 : 2,
    maximumFractionDigits: currency === 'TZS' ? 0 : 2,
  }).format(n);
}
