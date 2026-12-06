/** Number formatting for stock quantities and unit costs, and decimal input parsing. */
import type { StockUnit } from '@linenflow/shared';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

function intlLocale(language: string) {
  return language === 'sw' ? 'sw-TZ' : 'en-US';
}

/** Quantities (3 decimals) and unit costs (4 decimals) need more precision than money. */
export function useInventoryFormat() {
  const { t, i18n } = useTranslation();
  return React.useMemo(() => {
    const locale = intlLocale(i18n.language);
    const qtyFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
    const costFmt = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'TZS',
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    const qty = (v: string | number) => qtyFmt.format(Number(v));
    return {
      qty,
      /** "12.5 kg" — signed quantities keep their sign. */
      qtyUnit: (v: string | number, unit: StockUnit) =>
        t(`inventory.unitValue.${unit}`, { value: qty(v) }),
      signedQty: (v: string | number, unit: StockUnit) => {
        const n = Number(v);
        const text = t(`inventory.unitValue.${unit}`, { value: qtyFmt.format(Math.abs(n)) });
        return n > 0 ? `+${text}` : n < 0 ? `−${text}` : text;
      },
      unitCost: (v: string | number) => costFmt.format(Number(v)),
    };
  }, [t, i18n.language]);
}

/** Trims a decimal input; an empty field becomes null. */
export const decimalOrNull = (v: string | null | undefined) =>
  v == null || String(v).trim() === '' ? null : String(v).trim();
