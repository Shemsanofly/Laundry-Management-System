import type { InvoiceSummaryDto } from '@linenflow/shared';
import { fromMinor, inputAmount, minor, toMinor } from './money';

export type AllocationValues = Record<string, string>;

export interface AllocationCheck {
  /** Allocations to send, with positive amounts only. */
  allocations: { invoiceId: string; amount: string }[];
  totalMinor: number;
  rowErrors: Record<string, 'invalid' | 'overBalance'>;
  overAvailable: boolean;
  ok: boolean;
}

/** Validates allocation inputs against each invoice balance and the money available. */
export function checkAllocations(
  values: AllocationValues,
  invoices: InvoiceSummaryDto[],
  availableMinor: number | null,
): AllocationCheck {
  const rowErrors: AllocationCheck['rowErrors'] = {};
  const allocations: AllocationCheck['allocations'] = [];
  let totalMinor = 0;
  for (const inv of invoices) {
    const raw = values[inv.id]?.trim();
    if (!raw) continue;
    const amount = toMinor(raw);
    if (amount === null) {
      rowErrors[inv.id] = 'invalid';
      continue;
    }
    if (amount === 0) continue;
    if (amount > minor(inv.balance)) rowErrors[inv.id] = 'overBalance';
    totalMinor += amount;
    allocations.push({ invoiceId: inv.id, amount: fromMinor(amount) });
  }
  const overAvailable = availableMinor !== null && totalMinor > availableMinor;
  return {
    allocations,
    totalMinor,
    rowErrors,
    overAvailable,
    ok: Object.keys(rowErrors).length === 0 && !overAvailable,
  };
}

/** Spreads the available money over the invoices in the order given (oldest due first). */
export function autoAllocate(
  invoices: InvoiceSummaryDto[],
  availableMinor: number,
): AllocationValues {
  let left = availableMinor;
  const out: AllocationValues = {};
  for (const inv of invoices) {
    if (left <= 0) break;
    const take = Math.min(left, minor(inv.balance));
    if (take > 0) out[inv.id] = inputAmount(take);
    left -= take;
  }
  return out;
}
