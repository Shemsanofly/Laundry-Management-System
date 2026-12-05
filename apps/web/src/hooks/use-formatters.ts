import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/features/auth/auth-context';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatRelative,
  type FormatSettings,
} from '@/lib/format';

/** Formatters bound to the workspace timezone/date format and the user's language. */
export function useFormatters() {
  const { session } = useAuth();
  const { i18n } = useTranslation();
  const timezone = session?.tenant.settings.timezone ?? 'Africa/Dar_es_Salaam';
  const dateFormat = session?.tenant.settings.dateFormat ?? 'dd/MM/yyyy';
  const locale = i18n.language;
  return React.useMemo(() => {
    const s: FormatSettings = { timezone, dateFormat, locale };
    return {
      date: (v: string | Date | null | undefined) => formatDate(v, s),
      dateTime: (v: string | Date | null | undefined) => formatDateTime(v, s),
      relative: (v: string | Date | null | undefined) => formatRelative(v, s.locale),
      number: (v: number) => formatNumber(v, s.locale),
      money: (amount: string | number, currency: string) => formatMoney(amount, currency, s.locale),
    };
  }, [timezone, dateFormat, locale]);
}
