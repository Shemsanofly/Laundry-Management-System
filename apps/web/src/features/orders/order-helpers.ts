/** Queries, time-zone helpers and error handling shared by the order screens. */
import {
  COUNT_REQUIRED_FOR,
  ORDER_TRANSITIONS,
  type LocationDto,
  type OrderDetailDto,
  type OrderStatus,
  type PriceQuoteDto,
} from '@linenflow/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/auth-context';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

export function useOrder(id: string) {
  return useQuery({
    queryKey: opsKeys.order(id),
    queryFn: () => api<OrderDetailDto>(`/orders/${id}`),
    enabled: Boolean(id),
  });
}

export function useCustomerLocations(customerId: string | undefined) {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: [...opsKeys.customers, customerId, 'locations'],
    queryFn: () =>
      api<{ data: LocationDto[] }>(`/customers/${customerId}/locations`).then((r) => r.data),
    enabled: Boolean(customerId) && canAny(['customers.view', 'orders.create', 'orders.edit']),
  });
}

/** The prices that apply to a customer (contract list, own list, then the default list). */
export function usePriceQuote(customerId: string | undefined) {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: [...opsKeys.priceLists, 'quote', customerId],
    queryFn: () =>
      api<PriceQuoteDto>('/price-lists/quote', { query: { customerId: customerId ?? '' } }),
    enabled: Boolean(customerId) && canAny(['pricing.view', 'orders.create', 'orders.edit']),
  });
}

/**
 * Reports a failed order change. When someone else changed the order first, the latest version is
 * loaded so the user can try again on fresh data.
 */
export function handleOrderError(
  err: unknown,
  qc: QueryClient,
  t: TFunction,
  orderId?: string,
): void {
  if (err instanceof ApiError && err.code === 'ORDER_VERSION_CONFLICT') {
    toast.warning(t('orders.versionConflict'), { description: t('orders.versionConflictHint') });
    if (orderId) void qc.invalidateQueries({ queryKey: opsKeys.order(orderId) });
    invalidateOperations(qc);
    return;
  }
  showApiError(err);
}

// ── Time zones ─────────────────────────────────────────────────────────────

function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return asUtc - instant;
}

/** `yyyy-MM-ddTHH:mm` (wall clock in the workspace time zone) → ISO instant. */
export function wallTimeToIso(value: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  let instant = guess - zoneOffsetMs(guess, timeZone);
  // Re-evaluate once in case the guess fell on the other side of a DST change.
  instant = guess - zoneOffsetMs(instant, timeZone);
  return new Date(instant).toISOString();
}

/** ISO instant → `yyyy-MM-ddTHH:mm` in the workspace time zone (for datetime-local inputs). */
export function isoToWallTime(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '';
  const instant = new Date(iso).getTime();
  if (Number.isNaN(instant)) return '';
  return new Date(instant + zoneOffsetMs(instant, timeZone)).toISOString().slice(0, 16);
}

/** Start (00:00) or end (23:59:59.999) of a `yyyy-MM-dd` day in the workspace time zone. */
export function dayBoundary(day: string, timeZone: string, end = false): string | undefined {
  if (!day) return undefined;
  const start = wallTimeToIso(`${day}T00:00`, timeZone);
  if (!start) return undefined;
  return end ? new Date(new Date(start).getTime() + 86_400_000 - 1).toISOString() : start;
}

// ── Workflow ───────────────────────────────────────────────────────────────

/**
 * Forward moves a card can make in one tap: no count needed, not driven by a delivery run
 * (dispatch and failed deliveries are recorded on the run) and not completion, which follows
 * invoicing.
 */
export function quickMoves(status: OrderStatus): OrderStatus[] {
  if (status === 'OUT_FOR_DELIVERY') return [];
  return ORDER_TRANSITIONS[status].filter(
    (to) => !COUNT_REQUIRED_FOR[to] && to !== 'OUT_FOR_DELIVERY' && to !== 'COMPLETED',
  );
}
