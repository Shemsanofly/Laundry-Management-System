/** Order line helpers shared by the order forms. */
import type { LinenCategoryDto, PriceQuoteDto } from '@linenflow/shared';

export interface ItemRow {
  id?: string;
  serviceId: string;
  linenCategoryId: string;
  qtyExpected: number;
  weightKg?: string | null;
  notes?: string | null;
}

export interface ItemsForm {
  items: ItemRow[];
}

export const emptyItem = (serviceId = ''): ItemRow => ({
  serviceId,
  linenCategoryId: '',
  qtyExpected: 1,
  weightKg: null,
  notes: null,
});

export interface LinePrice {
  unit: 'PIECE' | 'KG';
  unitPrice: number;
  estimate: number;
}

/**
 * Estimated price of a line from the customer's quote. The API computes the binding amount when
 * the order is saved; this is only a preview.
 */
export function linePrice(
  row: ItemRow,
  quote: PriceQuoteDto | undefined,
  categories: LinenCategoryDto[] | undefined,
  isExpress: boolean,
): LinePrice | null {
  const price = quote?.items.find(
    (p) => p.serviceId === row.serviceId && p.linenCategoryId === row.linenCategoryId,
  );
  if (!price) return null;
  const unitPrice =
    Number(price.unitPrice) * (isExpress ? 1 + Number(price.expressSurchargePct) / 100 : 1);
  const qty = Number.isFinite(row.qtyExpected) ? row.qtyExpected : 0;
  let quantity = qty;
  if (price.unit === 'KG') {
    const std = categories?.find((c) => c.id === row.linenCategoryId)?.standardWeightKg;
    quantity = row.weightKg ? Number(row.weightKg) : std ? qty * Number(std) : 0;
  }
  return { unit: price.unit, unitPrice, estimate: Math.round(unitPrice * quantity * 100) / 100 };
}
