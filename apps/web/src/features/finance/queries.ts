import type { InvoiceSummaryDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { opsKeys } from '@/features/ops/queries';
import { api } from '@/lib/api';

/** Open (issued or part-paid) invoices of a customer, oldest due first. */
export function useOpenInvoices(customerId: string | null | undefined) {
  return useQuery({
    queryKey: [...opsKeys.payments, 'open-invoices', customerId],
    queryFn: () =>
      api<{ data: InvoiceSummaryDto[] }>('/payments/open-invoices', {
        query: { customerId },
      }).then((r) => r.data),
    enabled: Boolean(customerId),
  });
}
