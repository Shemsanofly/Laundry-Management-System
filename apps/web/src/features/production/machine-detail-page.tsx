import type { MachineDto, MaintenanceDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  AlertOctagonIcon,
  ArrowLeftIcon,
  CalendarPlusIcon,
  CheckIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
  WrenchIcon,
  XCircleIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { DueLabel, MachineStatusBadge, MaintenanceStatusBadge } from './badges';
import { BatchesTab } from './batches-tab';
import { Fact } from './common';
import { MachineDialog } from './machine-dialog';
import {
  CancelMaintenanceDialog,
  CompleteMaintenanceDialog,
  NewMaintenanceDialog,
} from './maintenance-dialogs';
import { invalidateProduction, prodKeys, useBranchOptions } from './queries';
import { showProductionError, useDaysUntil, useDuration, useStartMaintenance } from './utils';

function BackLink() {
  const { t } = useTranslation();
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 mb-3">
      <Link to="/machines">
        <ArrowLeftIcon /> {t('machines.back')}
      </Link>
    </Button>
  );
}

export function MachineDetailPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: prodKeys.machine(id),
    queryFn: ({ signal }) => api<MachineDto>(`/machines/${id}`, { signal }),
  });
  if (q.isError)
    return (
      <>
        <BackLink />
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          className="bg-card rounded-xl border"
        />
      </>
    );
  if (!q.data)
    return (
      <>
        <BackLink />
        <Skeleton className="mb-6 h-10 w-72" />
        <Skeleton className="h-64" />
      </>
    );
  return <MachineDetail machine={q.data} />;
}

type Dialog = 'edit' | 'breakdown' | 'schedule' | null;

function MachineDetail({ machine: m }: { machine: MachineDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can, canAny } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const duration = useDuration();
  const daysUntil = useDaysUntil();
  const branches = useBranchOptions();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [open, setOpen] = React.useState<Dialog>(null);
  const retired = m.status === 'RETIRED';

  const remove = useMutation({
    mutationFn: () => api(`/machines/${m.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: prodKeys.machine(m.id) });
      invalidateProduction(qc);
      toast.success(t('machines.deleted', { code: m.code }));
      void navigate('/machines');
    },
    onError: (err) => showProductionError(err, t, qc),
  });

  return (
    <>
      <BackLink />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {m.code} · {m.name}
            <MachineStatusBadge status={m.status} busy={Boolean(m.currentBatch)} />
          </span>
        }
        description={t('machines.subtitle', {
          type: t(`production.machineType.${m.type}`),
          branch: m.branch.name,
        })}
        actions={
          <>
            {!retired && canAny(['machines.edit', 'production.edit']) && (
              <Button variant="destructive" onClick={() => setOpen('breakdown')}>
                <AlertOctagonIcon /> {t('machines.maintenanceRecord.reportBreakdown')}
              </Button>
            )}
            {!retired && can('machines.edit') && (
              <Button variant="outline" onClick={() => setOpen('schedule')}>
                <CalendarPlusIcon /> {t('machines.maintenanceRecord.schedule')}
              </Button>
            )}
            {can('machines.edit') && (
              <Button variant="outline" onClick={() => setOpen('edit')}>
                <PencilIcon /> {t('machines.edit')}
              </Button>
            )}
            {can('machines.delete') && (
              <Button
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() =>
                  confirm({
                    title: t('machines.deleteTitle', { code: m.code }),
                    description: t('machines.deleteDescription'),
                    confirmLabel: t('common.delete'),
                    destructive: true,
                    onConfirm: () => remove.mutateAsync(),
                  })
                }
              >
                <Trash2Icon /> {t('common.delete')}
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="grid min-w-0 content-start gap-5">
          <MaintenanceHistory machine={m} />
          {can('production.view') && (
            <section aria-labelledby="machine-batches" className="grid gap-3">
              <h2 id="machine-batches" className="text-base font-semibold">
                {t('machines.recentBatches')}
              </h2>
              <BatchesTab machineId={m.id} />
            </section>
          )}
        </div>
        <div className="grid content-start gap-5">
          {m.currentBatch && (
            <Card>
              <CardHeader>
                <CardTitle>{t('machines.currentBatch')}</CardTitle>
              </CardHeader>
              <CardContent>
                {can('production.view') ? (
                  <Link
                    to={`/production/batches/${m.currentBatch.id}`}
                    className="font-medium hover:underline"
                  >
                    {m.currentBatch.batchNumber}
                  </Link>
                ) : (
                  <span className="font-medium">{m.currentBatch.batchNumber}</span>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>{t('machines.specs')}</CardTitle>
              <CardDescription>{t('machines.ratingsHint')}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4">
                <Fact label={t('machines.fields.capacityKg')}>
                  {m.capacityKg
                    ? t('production.kg', { value: f.number(Number(m.capacityKg)) })
                    : '—'}
                </Fact>
                <Fact label={t('machines.fields.cycleMinutes')}>
                  {m.cycleMinutes ? duration(m.cycleMinutes) : '—'}
                </Fact>
                <Fact label={t('machines.fields.powerKw')}>
                  {m.powerKw ? f.number(Number(m.powerKw)) : '—'}
                </Fact>
                <Fact label={t('machines.fields.waterLitresPerCycle')}>
                  {m.waterLitresPerCycle ? f.number(Number(m.waterLitresPerCycle)) : '—'}
                </Fact>
                <Fact label={t('machines.fields.operatingHours')}>
                  {f.number(Number(m.operatingHours))}
                </Fact>
                <Fact label={t('machines.fields.maintenanceIntervalDays')}>
                  {m.maintenanceIntervalDays
                    ? t('machines.everyDays', { count: m.maintenanceIntervalDays })
                    : '—'}
                </Fact>
                <Fact className="col-span-2" label={t('machines.fields.nextMaintenanceDue')}>
                  {retired ? (
                    '—'
                  ) : (
                    <DueLabel date={m.nextMaintenanceDue} days={daysUntil(m.nextMaintenanceDue)} />
                  )}
                </Fact>
                <Fact label={t('machines.fields.manufacturer')}>
                  {[m.manufacturer, m.model].filter(Boolean).join(' ') || '—'}
                </Fact>
                <Fact label={t('machines.fields.serialNumber')}>{m.serialNumber ?? '—'}</Fact>
                <Fact label={t('machines.fields.purchaseDate')}>
                  {m.purchaseDate ? f.date(m.purchaseDate) : '—'}
                </Fact>
              </dl>
              {m.notes && (
                <p className="text-muted-foreground mt-4 whitespace-pre-line text-sm">{m.notes}</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {can('machines.edit') && (
        <MachineDialog
          open={open === 'edit'}
          onOpenChange={(o) => !o && setOpen(null)}
          machine={m}
          branches={branches}
        />
      )}
      {!retired && (
        <>
          <NewMaintenanceDialog
            machine={m}
            kind="BREAKDOWN"
            open={open === 'breakdown'}
            onOpenChange={(o) => !o && setOpen(null)}
          />
          <NewMaintenanceDialog
            machine={m}
            kind="PLANNED"
            open={open === 'schedule'}
            onOpenChange={(o) => !o && setOpen(null)}
          />
        </>
      )}
      {confirmDialog}
    </>
  );
}

function MaintenanceHistory({ machine }: { machine: MachineDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const duration = useDuration();
  const [page, setPage] = React.useState(1);
  const [completing, setCompleting] = React.useState<MaintenanceDto | null>(null);
  const [cancelling, setCancelling] = React.useState<MaintenanceDto | null>(null);
  const start = useStartMaintenance();
  const canEdit = can('machines.edit');

  const query = { machineId: machine.id, page, pageSize: 10 };
  const list = useQuery({
    queryKey: [...prodKeys.maintenance, 'list', query],
    queryFn: ({ signal }) => api<Paginated<MaintenanceDto>>('/maintenance', { signal, query }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<MaintenanceDto, unknown>[]>(
    () => [
      {
        id: 'work',
        header: t('machines.maintenanceRecord.work'),
        cell: ({ row: { original: r } }) => (
          <div className="max-w-sm">
            <span className="font-medium">{r.title}</span>
            <span className="text-muted-foreground block text-xs">
              {t(`machines.maintenanceType.${r.type}`)}
              {r.reportedBy && ` · ${r.reportedBy.name}`}
            </span>
            {r.runningBatch && (
              <span className="text-muted-foreground block text-xs">
                {t('machines.maintenanceRecord.duringBatch', {
                  batch: r.runningBatch.batchNumber,
                })}
              </span>
            )}
            {r.resolution && (
              <span className="text-muted-foreground mt-1 block whitespace-pre-line text-xs">
                {r.resolution}
                {r.performedBy && ` (${r.performedBy})`}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'status',
        header: t('production.fields.status'),
        cell: ({ row: { original: r } }) => <MaintenanceStatusBadge status={r.status} />,
      },
      {
        id: 'when',
        header: t('machines.maintenanceRecord.when'),
        cell: ({ row: { original: r } }) => (
          <span className="text-xs">
            {r.completedAt
              ? t('machines.maintenanceRecord.completedOn', { date: f.dateTime(r.completedAt) })
              : r.startedAt
                ? t('machines.maintenanceRecord.startedOn', { date: f.dateTime(r.startedAt) })
                : r.scheduledFor
                  ? t('machines.maintenanceRecord.scheduledOn', { date: f.date(r.scheduledFor) })
                  : t('machines.maintenanceRecord.reportedOn', {
                      date: f.dateTime(r.reportedAt),
                    })}
            {r.downtimeMinutes != null && (
              <span className="text-muted-foreground block">
                {t('machines.maintenanceRecord.downtime', {
                  duration: duration(r.downtimeMinutes),
                })}
              </span>
            )}
          </span>
        ),
      },
      {
        id: 'cost',
        header: () => (
          <span className="block text-right">{t('machines.maintenanceRecord.cost')}</span>
        ),
        cell: ({ row: { original: r } }) => (
          <span className="tabular block text-right">
            {r.cost ? f.money(r.cost, 'TZS') : '—'}
            {r.expense && (
              <span className="text-muted-foreground block text-xs">
                {can('expenses.view') ? (
                  <Link to="/expenses" className="hover:underline">
                    {r.expense.expenseNumber}
                  </Link>
                ) : (
                  r.expense.expenseNumber
                )}{' '}
                · {t(`expenses.status.${r.expense.status}`)}
              </span>
            )}
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t('common.moreActions')}</span>,
        cell: ({ row: { original: r } }) =>
          canEdit && (r.status === 'OPEN' || r.status === 'IN_PROGRESS') ? (
            <div className="flex justify-end gap-1">
              {r.status === 'OPEN' && (
                <Button
                  size="sm"
                  variant="outline"
                  loading={start.isPending && start.variables?.path === `/${r.id}/start`}
                  onClick={() =>
                    start.mutate({ path: `/${r.id}/start`, body: { version: r.version } })
                  }
                >
                  <PlayIcon /> {t('machines.maintenanceRecord.start')}
                </Button>
              )}
              <Button size="sm" onClick={() => setCompleting(r)}>
                <CheckIcon /> {t('machines.maintenanceRecord.complete')}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('machines.maintenanceRecord.cancelLabel', { title: r.title })}
                onClick={() => setCancelling(r)}
              >
                <XCircleIcon />
              </Button>
            </div>
          ) : null,
      },
    ],
    [t, f, can, canEdit, duration, start],
  );

  return (
    <section aria-labelledby="machine-maintenance" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="machine-maintenance" className="text-base font-semibold">
          {t('machines.history')}
        </h2>
        {machine.openMaintenance > 0 && (
          <Badge variant="outline">
            <WrenchIcon aria-hidden />
            {t('machines.openMaintenance', { count: machine.openMaintenance })}
          </Badge>
        )}
      </div>
      {list.isError ? (
        <ErrorState
          error={list.error}
          onRetry={() => void list.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={list.data?.data}
          getRowId={(r) => r.id}
          loading={list.isFetching}
          meta={list.data?.meta}
          onPageChange={setPage}
          empty={
            <EmptyState
              icon={WrenchIcon}
              title={t('machines.noHistory')}
              description={t('machines.noHistoryDescription')}
            />
          }
        />
      )}
      <CompleteMaintenanceDialog record={completing} onClose={() => setCompleting(null)} />
      <CancelMaintenanceDialog record={cancelling} onClose={() => setCancelling(null)} />
    </section>
  );
}
