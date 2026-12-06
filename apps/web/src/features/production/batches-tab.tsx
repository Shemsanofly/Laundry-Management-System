import {
  BATCH_STAGES,
  BATCH_STATUSES,
  type BatchStage,
  type BatchStatus,
  type BatchSummaryDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { LayersIcon, SearchIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { BatchStatusBadge, StageBadge } from './badges';
import { useDuration } from './common';
import { prodKeys } from './queries';

const ALL = 'all';

/** Paginated batch history with filters; rows open the batch. */
export function BatchesTab({ branchId, machineId }: { branchId?: string; machineId?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const duration = useDuration();
  const [stage, setStage] = React.useState<BatchStage | ''>('');
  const [status, setStatus] = React.useState<BatchStatus | ''>('');
  const [delayedOnly, setDelayedOnly] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [page, setPage] = React.useState(1);
  const deferred = React.useDeferredValue(search);
  React.useEffect(() => setPage(1), [stage, status, delayedOnly, deferred, branchId]);

  const query = {
    branchId,
    machineId,
    stage: stage || undefined,
    status: status || undefined,
    delayedOnly: delayedOnly || undefined,
    search: deferred || undefined,
    page,
    pageSize: 25,
  };
  const list = useQuery({
    queryKey: [...prodKeys.batches, 'list', query],
    queryFn: ({ signal }) => api<Paginated<BatchSummaryDto>>('/batches', { signal, query }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<BatchSummaryDto, unknown>[]>(
    () => [
      {
        id: 'batch',
        header: t('production.fields.batch'),
        cell: ({ row: { original: b } }) => (
          <div>
            <span className="font-medium">{b.batchNumber}</span>
            {b.isRewash && (
              <span className="text-muted-foreground ml-1.5 text-xs">
                {t('production.rewash')}
              </span>
            )}
            <span className="text-muted-foreground block text-xs">
              {b.branch.code}
              {b.machine && ` · ${b.machine.code}`}
              {b.operator && ` · ${b.operator.name}`}
            </span>
          </div>
        ),
      },
      {
        id: 'stage',
        header: t('production.fields.stage'),
        cell: ({ row: { original: b } }) => <StageBadge stage={b.stage} />,
      },
      {
        id: 'status',
        header: t('production.fields.status'),
        cell: ({ row: { original: b } }) => (
          <BatchStatusBadge status={b.status} delayed={b.isDelayed} />
        ),
      },
      {
        id: 'weight',
        header: () => <span className="block text-right">{t('production.fields.weightKg')}</span>,
        cell: ({ row: { original: b } }) => (
          <span className="tabular block text-right">
            {b.weightKg ? f.number(Number(b.weightKg)) : '—'}
            {b.loadFactor && (
              <span className="text-muted-foreground block text-xs">
                {t('production.loadFactor', { percent: Math.round(Number(b.loadFactor) * 100) })}
              </span>
            )}
          </span>
        ),
      },
      {
        id: 'orders',
        header: () => <span className="block text-right">{t('production.fields.orders')}</span>,
        cell: ({ row: { original: b } }) => (
          <span className="tabular block text-right">{f.number(b.orderCount)}</span>
        ),
      },
      {
        id: 'time',
        header: t('production.fields.time'),
        cell: ({ row: { original: b } }) => (
          <span className="text-muted-foreground text-xs">
            {b.completedAt
              ? t('production.batch.completedAt', {
                  date: f.dateTime(b.completedAt),
                  duration: duration(b.durationMinutes),
                })
              : b.startedAt
                ? t('production.batch.startedAt', { date: f.dateTime(b.startedAt) })
                : t('production.batch.createdAt', { date: f.dateTime(b.createdAt) })}
          </span>
        ),
      },
    ],
    [t, f, duration],
  );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:w-64">
          <Label htmlFor="batches-search" className="sr-only">
            {t('production.batches.search')}
          </Label>
          <SearchIcon
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            id="batches-search"
            type="search"
            className="pl-8"
            placeholder={t('production.batches.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={stage || ALL} onValueChange={(v) => setStage(v === ALL ? '' : (v as BatchStage))}>
          <SelectTrigger className="w-36" aria-label={t('production.fields.stage')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('production.batches.allStages')}</SelectItem>
            {BATCH_STAGES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`production.stage.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status || ALL}
          onValueChange={(v) => setStatus(v === ALL ? '' : (v as BatchStatus))}
        >
          <SelectTrigger className="w-40" aria-label={t('production.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('production.batches.allStatuses')}</SelectItem>
            {BATCH_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`production.batchStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex h-9 items-center gap-2">
          <Switch id="batches-delayed" checked={delayedOnly} onCheckedChange={setDelayedOnly} />
          <Label htmlFor="batches-delayed" className="font-normal">
            {t('production.batches.delayedOnly')}
          </Label>
        </div>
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
          getRowId={(b) => b.id}
          loading={list.isFetching}
          meta={list.data?.meta}
          onPageChange={setPage}
          onRowClick={(b) => void navigate(`/production/batches/${b.id}`)}
          empty={
            <EmptyState
              icon={LayersIcon}
              title={t('production.batches.empty')}
              description={t('production.batches.emptyDescription')}
            />
          }
        />
      )}
    </div>
  );
}
