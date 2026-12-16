/** Shared queries and cache keys for the operations, logistics and finance screens. */
import type {
  CustomerSummaryDto,
  LinenCategoryDto,
  PriceListDto,
  ServiceDto,
  VehicleDto,
} from '@linenflow/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';

export const opsKeys = {
  services: ['services'] as const,
  categories: ['linen-categories'] as const,
  priceLists: ['price-lists'] as const,
  priceList: (id: string) => ['price-lists', id] as const,
  customers: ['customers'] as const,
  customer: (id: string) => ['customers', id] as const,
  customerStatement: (id: string) => ['customers', id, 'statement'] as const,
  contracts: ['contracts'] as const,
  orders: ['orders'] as const,
  order: (id: string) => ['orders', id] as const,
  discrepancies: ['discrepancies'] as const,
  runs: ['runs'] as const,
  run: (id: string) => ['runs', id] as const,
  vehicles: ['vehicles'] as const,
  drivers: ['runs', 'drivers'] as const,
  invoices: ['invoices'] as const,
  invoice: (id: string) => ['invoices', id] as const,
  // Under 'invoices', so refreshing invoices refreshes credit notes too.
  creditNotes: ['invoices', 'credit-notes'] as const,
  creditNote: (id: string) => ['invoices', 'credit-notes', id] as const,
  payments: ['payments'] as const,
  quotations: ['quotations'] as const,
  quotation: (id: string) => ['quotations', id] as const,
  recurringInvoices: ['recurring-invoices'] as const,
  recurringInvoice: (id: string) => ['recurring-invoices', id] as const,
  dashboard: ['dashboard'] as const,
  reports: ['reports'] as const,
};

/**
 * Orders feed invoices, runs, customers' balances, the dashboard and reports; refresh them all
 * after any order, run or money change.
 */
export function invalidateOperations(qc: QueryClient) {
  for (const key of [
    opsKeys.orders,
    opsKeys.discrepancies,
    opsKeys.runs,
    opsKeys.invoices,
    opsKeys.payments,
    opsKeys.customers,
    opsKeys.dashboard,
    opsKeys.reports,
  ]) {
    void qc.invalidateQueries({ queryKey: key });
  }
}

const CATALOG_READERS = ['pricing.view', 'orders.view', 'orders.create'] as const;

export function useServices(includeInactive = false) {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: [...opsKeys.services, { includeInactive }],
    queryFn: () =>
      api<{ data: ServiceDto[] }>('/services', { query: { includeInactive } }).then((r) => r.data),
    enabled: canAny([...CATALOG_READERS]),
    staleTime: 60_000,
  });
}

export function useLinenCategories(includeInactive = false) {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: [...opsKeys.categories, { includeInactive }],
    queryFn: () =>
      api<{ data: LinenCategoryDto[] }>('/linen-categories', { query: { includeInactive } }).then(
        (r) => r.data,
      ),
    enabled: canAny([...CATALOG_READERS]),
    staleTime: 60_000,
  });
}

export function usePriceLists() {
  const { can } = useAuth();
  return useQuery({
    queryKey: opsKeys.priceLists,
    queryFn: () => api<{ data: PriceListDto[] }>('/price-lists').then((r) => r.data),
    enabled: can('pricing.view'),
  });
}

export function useVehicles() {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: opsKeys.vehicles,
    queryFn: () => api<{ data: VehicleDto[] }>('/vehicles').then((r) => r.data),
    enabled: canAny(['vehicles.view', 'logistics.create', 'logistics.edit']),
  });
}

export interface DriverOption {
  id: string;
  name: string;
}

export function useDrivers() {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: opsKeys.drivers,
    queryFn: () => api<{ data: DriverOption[] }>('/runs/drivers').then((r) => r.data),
    enabled: canAny(['logistics.create', 'logistics.edit']),
  });
}

/** Active customers for pickers, searched on the server. */
export function useCustomerOptions(search: string) {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: [...opsKeys.customers, 'options', search],
    queryFn: ({ signal }) =>
      api<Paginated<CustomerSummaryDto>>('/customers', {
        signal,
        query: { search, status: 'active', pageSize: 20, sort: 'name', order: 'asc' },
      }).then((r) => r.data),
    enabled: canAny(['customers.view', 'orders.create', 'invoices.create', 'payments.create']),
    placeholderData: (prev) => prev,
  });
}

/** Today's date (YYYY-MM-DD) in the workspace timezone. */
export function todayInZone(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
