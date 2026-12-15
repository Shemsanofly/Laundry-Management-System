import type { QueryClient } from '@tanstack/react-query';

/** Query keys of the customer portal. Everything lives under `portal` so one event refreshes all. */
export const portalKeys = {
  all: ['portal'] as const,
  account: ['portal', 'account'] as const,
  overview: ['portal', 'overview'] as const,
  orders: ['portal', 'orders'] as const,
  order: (id: string) => ['portal', 'orders', id] as const,
  deliveries: ['portal', 'deliveries'] as const,
  issues: ['portal', 'issues'] as const,
  requests: ['portal', 'requests'] as const,
  complaints: ['portal', 'complaints'] as const,
  complaint: (id: string) => ['portal', 'complaints', id] as const,
  agreements: ['portal', 'agreements'] as const,
  invoices: ['portal', 'invoices'] as const,
  balance: ['portal', 'balance'] as const,
  payments: ['portal', 'payments'] as const,
  // Under 'invoices', so refreshing invoices refreshes credit notes too.
  creditNotes: ['portal', 'invoices', 'credit-notes'] as const,
  statement: ['portal', 'invoices', 'statement'] as const,
  quotations: ['portal', 'quotations'] as const,
  report: (month: string) => ['portal', 'report', month] as const,
};

/** Something of this customer changed (an order moved, a reply arrived): refresh the portal. */
export function invalidatePortal(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: portalKeys.all });
}

/** Query keys of the staff screens for complaints and collection requests. */
export const serviceDeskKeys = {
  complaints: ['complaints'] as const,
  complaint: (id: string) => ['complaints', id] as const,
  assignees: ['complaints', 'assignees'] as const,
  requests: ['collection-requests'] as const,
  portalUsers: (customerId: string) => ['customers', customerId, 'portal-users'] as const,
};

export function invalidateServiceDesk(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: serviceDeskKeys.complaints });
  void qc.invalidateQueries({ queryKey: serviceDeskKeys.requests });
}

/** The current month in the workspace's time zone, as `YYYY-MM`. */
export function currentMonth(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' })
    .format(new Date())
    .slice(0, 7);
}

/** Today in the workspace's time zone, as `YYYY-MM-DD`. */
export function today(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
