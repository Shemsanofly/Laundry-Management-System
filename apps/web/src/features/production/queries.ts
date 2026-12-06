/** Queries and cache keys for production, machines, maintenance and quality control. */
import type {
  BatchDetailDto,
  EmployeeDto,
  InventoryItemDto,
  MachineDto,
  ProductionBoardDto,
} from '@linenflow/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { adminKeys } from '@/features/admin-queries';
import { useAuth } from '@/features/auth/auth-context';
import { invalidateOperations } from '@/features/ops/queries';
import { api } from '@/lib/api';
import type { BranchDto, Paginated } from '@/lib/types';

export const prodKeys = {
  all: ['production'] as const,
  board: (branchId?: string) => ['production', 'board', { branchId }] as const,
  forecast: (branchId?: string) => ['production', 'forecast', { branchId }] as const,
  stats: ['production', 'stats'] as const,
  batches: ['production', 'batches'] as const,
  batch: (id: string) => ['production', 'batches', id] as const,
  machines: ['production', 'machines'] as const,
  machine: (id: string) => ['production', 'machines', id] as const,
  maintenance: ['production', 'maintenance'] as const,
  inspections: ['production', 'inspections'] as const,
  inspection: (id: string) => ['production', 'inspections', id] as const,
  operators: ['production', 'operators'] as const,
  items: ['production', 'stock-items'] as const,
};

/**
 * Batches move orders, use stock and change machine status: refresh production, the order
 * screens and reports together.
 */
export function invalidateProduction(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: prodKeys.all });
  void qc.invalidateQueries({ queryKey: ['inventory'] });
  void qc.invalidateQueries({ queryKey: ['expenses'] });
  invalidateOperations(qc);
}

export function useBatch(id: string) {
  return useQuery({
    queryKey: prodKeys.batch(id),
    queryFn: ({ signal }) => api<BatchDetailDto>(`/batches/${id}`, { signal }),
  });
}

export function useBoard(branchId?: string) {
  return useQuery({
    queryKey: prodKeys.board(branchId),
    queryFn: ({ signal }) =>
      api<ProductionBoardDto>('/production/board', { signal, query: { branchId } }),
    // Realtime events refresh the board; polling covers a dropped connection.
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });
}

export function useMachines(filters: { branchId?: string; includeRetired?: boolean } = {}) {
  return useQuery({
    queryKey: [...prodKeys.machines, filters],
    queryFn: ({ signal }) =>
      api<{ data: MachineDto[] }>('/machines', { signal, query: filters }).then((r) => r.data),
    placeholderData: (prev) => prev,
  });
}

/** Active employees of a branch, to assign as operator (needs employees.view). */
export function useOperators(branchId: string | undefined) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...prodKeys.operators, branchId],
    queryFn: ({ signal }) =>
      api<Paginated<EmployeeDto>>('/employees', {
        signal,
        query: { branchId, status: 'ACTIVE', pageSize: 100 },
      }).then((r) => r.data),
    enabled: Boolean(branchId) && can('employees.view'),
  });
}

/** Active stock items for consumption (needs inventory.view). */
export function useStockItems(search: string) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...prodKeys.items, search],
    queryFn: ({ signal }) =>
      api<Paginated<InventoryItemDto>>('/inventory/items', {
        signal,
        query: { search, pageSize: 50 },
      }).then((r) => r.data),
    enabled: can('inventory.view'),
    placeholderData: (prev) => prev,
  });
}

export interface BranchOption {
  id: string;
  code: string;
  name: string;
}

/**
 * Branches the user works at. Named from the branch list when the user may read it, otherwise
 * from the machines they can see (every producing branch has machines).
 */
export function useBranchOptions(): BranchOption[] {
  const { can, session } = useAuth();
  const user = session?.user;
  const viaAdmin = can('branches.view');
  // Same cache entry as the branch list elsewhere, but only fetched when allowed.
  const admin = useQuery({
    queryKey: adminKeys.branches,
    queryFn: () => api<{ data: BranchDto[] }>('/branches').then((r) => r.data),
    enabled: viaAdmin,
  });
  const machines = useQuery({
    queryKey: [...prodKeys.machines, 'branches'],
    queryFn: () => api<{ data: MachineDto[] }>('/machines').then((r) => r.data),
    enabled: !viaAdmin && can('machines.view'),
  });
  // Memoized: dialogs reset their form when this list changes identity.
  return React.useMemo(() => {
    if (!user) return [];
    const allowed = (id: string) => user.allBranches || user.branchIds.includes(id);
    if (viaAdmin)
      return (admin.data ?? [])
        .filter((b) => b.isActive && allowed(b.id))
        .map(({ id, code, name }) => ({ id, code, name }));
    const seen = new Map<string, BranchOption>();
    for (const m of machines.data ?? []) if (allowed(m.branch.id)) seen.set(m.branch.id, m.branch);
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [user, viaAdmin, admin.data, machines.data]);
}
