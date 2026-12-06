/** Hooks and helpers shared by the production, machine and quality screens. */
import type { InspectionDto, MaintenanceDto, OrderSummaryDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useSession } from '@/features/auth/auth-context';
import { opsKeys, todayInZone } from '@/features/ops/queries';
import { api, ApiError } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { invalidateProduction } from './queries';

/** Current time, refreshed every `ms` (elapsed timers on running batches). */
export function useNow(ms = 30_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export function minutesSince(iso: string | null, now: number): number | null {
  return iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)) : null;
}

/** "1 h 25 min" / "40 min" */
export function useDuration() {
  const { t } = useTranslation();
  return React.useCallback(
    (minutes: number | null | undefined) => {
      if (minutes == null) return '—';
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return h ? t('production.duration.hm', { h, m }) : t('production.duration.m', { m });
    },
    [t],
  );
}

/** Parses a decimal string field; empty → undefined. */
export const optionalDecimal = (v: string) => (v.trim() === '' ? undefined : v.trim());

/** Error codes from the production API that get a translated headline. */
const KNOWN_CODES = [
  'MACHINE_UNAVAILABLE',
  'MACHINE_BUSY',
  'OVER_CAPACITY',
  'ORDER_NOT_READY',
  'ORDER_ON_BATCH',
  'INSUFFICIENT_STOCK',
  'VERSION_CONFLICT',
  'MACHINE_IN_USE',
  'INSPECTION_PENDING',
  'ORDER_NOT_IN_QC',
  'INVALID_STATE',
] as const;

/**
 * Shows a production error: a translated headline for known conflicts with the server's
 * specific message (order numbers, quantities) underneath. Stale data is refreshed.
 */
export function showProductionError(err: unknown, t: TFunction, qc?: QueryClient) {
  if (err instanceof ApiError && (KNOWN_CODES as readonly string[]).includes(err.code)) {
    toast.error(t(`production.errors.${err.code}`), { description: err.message });
    if (qc && err.status === 409) invalidateProduction(qc);
    return;
  }
  showApiError(err);
}

/** Whole days from today in the workspace time zone to a yyyy-MM-dd date. */
export function useDaysUntil() {
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  return React.useCallback(
    (date: string | null): number | undefined => {
      if (!date) return undefined;
      return Math.round(
        (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
      );
    },
    [today],
  );
}

export const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS = 10;

/** Client-side pre-check for a friendlier message; the server enforces the same limits. */
export function photoProblem(file: File): 'type' | 'size' | null {
  if (!PHOTO_TYPES.includes(file.type)) return 'type';
  if (file.size > MAX_PHOTO_BYTES) return 'size';
  return null;
}

export function uploadInspectionPhoto(inspectionId: string, file: File) {
  const body = new FormData();
  body.append('file', file);
  return api<InspectionDto>(`/inspections/${inspectionId}/photos`, { method: 'POST', body });
}

/** Orders waiting at quality control (oldest due first). */
export function useQcOrders(branchId?: string) {
  return useQuery({
    queryKey: [...opsKeys.orders, 'qc', { branchId }],
    queryFn: ({ signal }) =>
      api<{ data: OrderSummaryDto[]; meta: { total: number } }>('/orders', {
        signal,
        query: {
          status: 'QUALITY_CONTROL',
          branchId,
          sort: 'dueAt',
          order: 'asc',
          pageSize: 100,
        },
      }),
  });
}

export function useMaintenanceMutation(success: (r: MaintenanceDto) => string, onDone: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api<MaintenanceDto>(`/maintenance${path}`, { method: 'POST', body }),
    onSuccess: (r) => {
      invalidateProduction(qc);
      toast.success(success(r));
      onDone();
    },
    onError: (err) => showProductionError(err, t, qc),
  });
}

/** Start work on open maintenance (the machine goes under maintenance). */
export function useStartMaintenance() {
  const { t } = useTranslation();
  return useMaintenanceMutation(
    (r) => t('machines.maintenanceRecord.startedToast', { title: r.title }),
    () => undefined,
  );
}
