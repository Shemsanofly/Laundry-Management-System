import type { RunDetailDto, RunStopDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { useAuth, useSession } from '@/features/auth/auth-context';
import type { DriverOption } from '@/features/ops/queries';
import { api } from '@/lib/api';
import { useFormatters } from '@/hooks/use-formatters';

/**
 * Formats a date-only value (YYYY-MM-DD). Noon UTC keeps the calendar day in every timezone
 * the workspace may use.
 */
export function useDayFormatter() {
  const f = useFormatters();
  return (day: string | null | undefined) => (day ? f.date(`${day.slice(0, 10)}T12:00:00Z`) : '—');
}

/** Dispatch staff (`logistics.edit`) or the run's own driver may move it forward. */
export function useCanOperateRun(run: Pick<RunDetailDto, 'driver'> | undefined): boolean {
  const { can } = useAuth();
  const { user } = useSession();
  if (!run) return false;
  if (can('logistics.edit')) return true;
  return can('logistics.view_assigned') && run.driver.id === user.id;
}

/** Quantity shown as the starting point for a stop's count: the last count taken. */
export function previousCount(stop: RunStopDto, item: RunStopDto['order']['items'][number]) {
  if (stop.type === 'COLLECTION') return item.qtyCollected ?? item.qtyExpected;
  return item.qtyDelivered ?? item.qtyReceived ?? item.qtyCollected ?? item.qtyExpected;
}

/** Quantity the count is compared against: expected at collection, received at delivery. */
export function baselineCount(stop: RunStopDto, item: RunStopDto['order']['items'][number]) {
  if (stop.type === 'COLLECTION') return item.qtyExpected;
  return item.qtyReceived ?? item.qtyCollected ?? item.qtyExpected;
}

export function mapsUrl(address: string, city: string | null) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    [address, city].filter(Boolean).join(', '),
  )}`;
}

/** Drivers who may work runs of a branch (unrestricted drivers or those assigned to it). */
export function useBranchDrivers(branchId: string | undefined) {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: ['runs', 'drivers', branchId ?? ''],
    queryFn: ({ signal }) =>
      api<{ data: DriverOption[] }>('/runs/drivers', { signal, query: { branchId } }).then(
        (r) => r.data,
      ),
    enabled: Boolean(branchId) && canAny(['logistics.create', 'logistics.edit']),
  });
}
