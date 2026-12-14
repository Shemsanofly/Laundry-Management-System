import type {
  InvoicePaymentRequestsDto,
  PaymentCollectionStatusDto,
  PaymentRequestDto,
  PaymentRequestStatus,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api';

export const paymentCollectionKeys = {
  all: ['payment-collection'] as const,
  status: ['payment-collection', 'status'] as const,
  requests: ['payment-collection', 'requests'] as const,
  request: (id: string) => ['payment-collection', 'requests', 'detail', id] as const,
  invoice: (invoiceId: string) => ['payment-collection', 'invoice', invoiceId] as const,
};

/** How often an open request is re-read while the customer is approving it. */
export const POLL_MS = 4_000;

export function isOpenRequest(status: PaymentRequestStatus): boolean {
  return status === 'PENDING' || status === 'SUBMITTED';
}

/**
 * Whether mobile-money collection is available in this workspace (plan, platform switch and a
 * configured provider). Only staff who can see payments or invoices ask; for everyone else the
 * feature does not exist in the UI.
 */
export function usePaymentCollectionStatus() {
  const { session, canAny } = useAuth();
  const allowed =
    session?.user.role.audience === 'STAFF' &&
    canAny(['payments.view', 'payments.create', 'invoices.view']);
  return useQuery({
    queryKey: paymentCollectionKeys.status,
    queryFn: () => api<PaymentCollectionStatusDto>('/payment-collection/status'),
    enabled: allowed,
    staleTime: 60_000,
    retry: false,
  });
}

/** True only when the status endpoint said so; hidden while loading or on error. */
export function usePaymentCollectionAvailable(): boolean {
  return usePaymentCollectionStatus().data?.available === true;
}

/** Requests of one invoice, re-read every few seconds while one of them is still open. */
export function useInvoicePaymentRequests(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: paymentCollectionKeys.invoice(invoiceId),
    queryFn: () =>
      api<InvoicePaymentRequestsDto>(`/payment-collection/invoices/${invoiceId}/requests`),
    enabled,
    refetchInterval: (q) =>
      q.state.data?.data.some((r) => isOpenRequest(r.status)) ? POLL_MS : false,
  });
}

/** One request, re-read while it is open and stopped once it reaches a final state. */
export function usePaymentRequest(id: string | null) {
  return useQuery({
    queryKey: paymentCollectionKeys.request(id ?? ''),
    queryFn: () => api<PaymentRequestDto>(`/payment-collection/requests/${id}`),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data && isOpenRequest(q.state.data.status) ? POLL_MS : false),
  });
}
