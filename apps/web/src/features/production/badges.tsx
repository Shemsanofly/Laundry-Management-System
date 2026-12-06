import type {
  BatchStage,
  BatchStatus,
  InspectionResult,
  MachineStatus,
  MaintenanceStatus,
} from '@linenflow/shared';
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
import { Badge } from '@/components/ui/badge';
import { useFormatters } from '@/hooks/use-formatters';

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
  return <Badge variant={MAINTENANCE[status]}>{t(`production.maintenanceStatus.${status}`)}</Badge>;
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

/** Due date with an explicit overdue / due-soon label (never colour alone). */
export function DueLabel({ date, days }: { date: string | null; days?: number }) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (!date) return <span className="text-muted-foreground">{t('machines.notScheduled')}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="tabular">{f.date(date)}</span>
      {days != null && days < 0 && (
        <Badge variant="destructive">
          <AlertTriangleIcon aria-hidden /> {t('machines.overdue', { count: -days })}
        </Badge>
      )}
      {days === 0 && <Badge variant="warning">{t('machines.dueToday')}</Badge>}
      {days != null && days > 0 && days <= 7 && (
        <Badge variant="warning">{t('machines.dueIn', { count: days })}</Badge>
      )}
    </span>
  );
}
