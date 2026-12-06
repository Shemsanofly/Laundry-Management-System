import type {
  BatchStage,
  BatchStatus,
  InspectionResult,
  MachineStatus,
  MaintenanceStatus,
} from '@linenflow/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  ClockIcon,
  PauseCircleIcon,
  WrenchIcon,
  XCircleIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { ApiError } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { invalidateProduction } from './queries';

type Variant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info';

const MACHINE: Record<MachineStatus, [Variant, typeof CircleDotIcon]> = {
  OPERATIONAL: ['success', CheckCircle2Icon],
  UNDER_MAINTENANCE: ['warning', WrenchIcon],
  BROKEN_DOWN: ['destructive', AlertTriangleIcon],
  RETIRED: ['secondary', PauseCircleIcon],
};

/** Machine status, with an icon so it never relies on colour alone. */
export function MachineStatusBadge({ status, busy }: { status: MachineStatus; busy?: boolean }) {
  const { t } = useTranslation();
  if (status === 'OPERATIONAL' && busy)
    return (
      <Badge variant="info">
        <CircleDotIcon aria-hidden /> {t('production.machine.running')}
      </Badge>
    );
  const [variant, Icon] = MACHINE[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden /> {t(`production.machineStatus.${status}`)}
    </Badge>
  );
}

const BATCH: Record<BatchStatus, Variant> = {
  PLANNED: 'info',
  RUNNING: 'default',
  COMPLETED: 'success',
  CANCELLED: 'secondary',
};

export function BatchStatusBadge({ status, delayed }: { status: BatchStatus; delayed?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant={BATCH[status]}>{t(`production.batchStatus.${status}`)}</Badge>
      {delayed && <DelayedBadge />}
    </span>
  );
}

export function DelayedBadge() {
  const { t } = useTranslation();
  return (
    <Badge variant="destructive">
      <ClockIcon aria-hidden /> {t('production.delayed')}
    </Badge>
  );
}

export function StageBadge({ stage }: { stage: BatchStage }) {
  const { t } = useTranslation();
  return <Badge variant="outline">{t(`production.stage.${stage}`)}</Badge>;
}

const MAINTENANCE: Record<MaintenanceStatus, Variant> = {
  OPEN: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'secondary',
};

export function MaintenanceStatusBadge({ status }: { status: MaintenanceStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant={MAINTENANCE[status]}>{t(`production.maintenanceStatus.${status}`)}</Badge>
  );
}

export function InspectionResultBadge({
  result,
  awaitingApproval,
}: {
  result: InspectionResult;
  awaitingApproval?: boolean;
}) {
  const { t } = useTranslation();
  if (result === 'FAILED')
    return (
      <Badge variant="destructive">
        <XCircleIcon aria-hidden /> {t('quality.result.FAILED')}
      </Badge>
    );
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant="success">
        <CheckCircle2Icon aria-hidden /> {t('quality.result.PASSED')}
      </Badge>
      {awaitingApproval && <Badge variant="warning">{t('quality.awaitingApproval')}</Badge>}
    </span>
  );
}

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
