/** Chart theme shared by the dashboard and the reports: colours follow the theme's CSS variables. */
import * as React from 'react';
import { useTranslation } from 'react-i18next';

export const SERIES = {
  primary: 'var(--primary)',
  secondary: 'var(--info)',
  good: 'var(--success)',
  caution: 'var(--warning)',
  bad: 'var(--destructive)',
  muted: 'var(--muted-foreground)',
} as const;

export const AXIS_TICK = { fill: 'var(--muted-foreground)', fontSize: 12 } as const;
export const GRID_STROKE = 'var(--border)';
export const TOOLTIP_STYLE: React.CSSProperties = {
  background: 'var(--popover)',
  color: 'var(--popover-foreground)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  fontSize: 12,
  boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)',
};
export const TOOLTIP_CURSOR = { fill: 'var(--muted)', opacity: 0.5 };

function intlLocale(language: string) {
  return language === 'sw' ? 'sw-TZ' : 'en-GB';
}

/** Formatters for date-only values (YYYY-MM-DD / YYYY-MM) that never shift across timezones. */
export function useDayFormatters() {
  const { i18n } = useTranslation();
  const locale = intlLocale(i18n.language);
  return React.useMemo(() => {
    const day = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    const longDay = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const month = new Intl.DateTimeFormat(locale, {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const compact = new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    return {
      day: (d: string) => day.format(new Date(`${d}T00:00:00Z`)),
      longDay: (d: string) => longDay.format(new Date(`${d}T00:00:00Z`)),
      month: (m: string) => month.format(new Date(`${m}-01T00:00:00Z`)),
      compact: (n: number) => compact.format(n),
    };
  }, [locale]);
}
