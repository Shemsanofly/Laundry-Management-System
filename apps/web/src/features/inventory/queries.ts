/** Cache keys and shared queries for inventory, purchasing, expenses and utility meters. */
import type {
  InventoryItemDto,
  MachineDto,
  StockMovementType,
  SupplierDto,
} from '@linenflow/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useBranches } from '@/features/admin-queries';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';

export const invKeys = {
  items: ['inventory', 'items'] as const,
  stock: ['inventory', 'stock'] as const,
  valuation: ['inventory', 'valuation'] as const,
  movements: ['inventory', 'movements'] as const,
  suppliers: ['suppliers'] as const,
  purchaseOrders: ['purchase-orders'] as const,
  purchaseOrder: (id: string) => ['purchase-orders', id] as const,
  expenses: ['expenses'] as const,
  readings: ['utility-readings'] as const,
  machines: ['machines', 'options'] as const,
};

/** Stock changes move levels, the ledger, valuation, item totals and cost reports. */
export function invalidateStock(qc: QueryClient) {
  for (const key of [
    ['inventory'],
    invKeys.purchaseOrders,
    opsKeys.reports,
    opsKeys.dashboard,
  ] as const) {
    void qc.invalidateQueries({ queryKey: key });
  }
}

/** Expenses and meter readings feed the cost reports. */
export function invalidateCosts(qc: QueryClient, key: readonly string[]) {
  void qc.invalidateQueries({ queryKey: key });
  void qc.invalidateQueries({ queryKey: opsKeys.reports });
  void qc.invalidateQueries({ queryKey: opsKeys.dashboard });
}

/** Active branches the user can see (the branch list needs no permission). */
export function useBranchOptions() {
  const branches = useBranches();
  return {
    ...branches,
    data: branches.data?.filter((b) => b.isActive),
  };
}

export function useItemOptions(search: string, enabled = true) {
  return useQuery({
    queryKey: [...invKeys.items, 'options', search],
    queryFn: ({ signal }) =>
      api<Paginated<InventoryItemDto>>('/inventory/items', {
        signal,
        query: { search: search || undefined, pageSize: 20 },
      }).then((r) => r.data),
    enabled,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}

export function useSupplierOptions(search: string, enabled = true) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...invKeys.suppliers, 'options', search],
    queryFn: ({ signal }) =>
      api<Paginated<SupplierDto>>('/suppliers', {
        signal,
        query: { search: search || undefined, pageSize: 20 },
      }).then((r) => r.data),
    enabled: enabled && can('suppliers.view'),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}

/** Machines of a branch, for linking a repair expense (needs machines.view). */
export function useMachineOptions(branchId: string | null | undefined) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...invKeys.machines, branchId],
    queryFn: ({ signal }) =>
      api<{ data: MachineDto[] }>('/machines', {
        signal,
        query: { branchId: branchId ?? undefined },
      }).then((r) => r.data),
    enabled: Boolean(branchId) && can('machines.view'),
    staleTime: 60_000,
  });
}

/** Movements that bring stock in carry their own unit cost; the rest use the average. */
export const INBOUND_TYPES: readonly StockMovementType[] = ['OPENING', 'RECEIPT', 'TRANSFER_IN'];
