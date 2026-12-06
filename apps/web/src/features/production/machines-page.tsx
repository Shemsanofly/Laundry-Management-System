import {
  MACHINE_TYPES,
  type MachineDto,
  type MachineType,
  type MaintenanceDueDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangleIcon, CogIcon, PlusIcon, WrenchIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { MachineStatusBadge } from './badges';
import { BranchSelect, useDuration } from './common';
import { MachineDialog } from './machine-dialog';
import { prodKeys, useBranchOptions, useMachines } from './queries';

const ALL = 'all';
const DUE_WINDOW_DAYS = 14;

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
      {days != null && days >= 0 && days <= 7 && (
        <Badge variant="warning">{t('machines.dueIn', { count: days })}</Badge>
      )}
    </span>
  );
}

/** Whole days from today (in the browser's calendar) to a yyyy-MM-dd date. */
function daysUntil(date: string | null): number | undefined {
  if (!date) return undefined;
  const today = new Date();
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.parse(`${date}T00:00:00Z`) - start) / 86_400_000);
}

export function MachinesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const duration = useDuration();
  const branches = useBranchOptions();
  const [params, setParams] = useSearchParams();
  const branchId = params.get('branchId') ?? '';
  const [type, setType] = React.useState<MachineType | ''>('');
  const [includeRetired, setIncludeRetired] = React.useState(false);
  const [creating, setCreating] = React.useState(false);

  const list = useMachines({ branchId: branchId || undefined, includeRetired });
  const rows = React.useMemo(
    () => (list.data ?? []).filter((m) => !type || m.type === type),
    [list.data, type],
  );
  const due = useQuery({
    queryKey: [...prodKeys.maintenance, 'due', DUE_WINDOW_DAYS],
    queryFn: ({ signal }) =>
      api<{ data: MaintenanceDueDto[] }>('/maintenance/due', {
        signal,
        query: { days: DUE_WINDOW_DAYS },
      }).then((r) => r.data),
  });
  const dueRows = (due.data ?? []).filter((d) => !branchId || d.machine.branch.id === branchId);

  const columns = React.useMemo<ColumnDef<MachineDto, unknown>[]>(
    () => [
      {
        id: 'machine',
        header: t('production.fields.machine'),
        cell: ({ row: { original: m } }) => (
          <div>
            <span className="font-medium">{m.code}</span>
            <span className="text-muted-foreground ml-1.5">{m.name}</span>
            <span className="text-muted-foreground block text-xs">
              {t(`production.machineType.${m.type}`)} · {m.branch.name}
            </span>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('production.fields.status'),
        cell: ({ row: { original: m } }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <MachineStatusBadge status={m.status} busy={Boolean(m.currentBatch)} />
            {m.openMaintenance > 0 && (
              <Badge variant="outline">
                <WrenchIcon aria-hidden />
                {t('machines.openMaintenance', { count: m.openMaintenance })}
              </Badge>
            )}
          </div>
        ),
      },
      {
        id: 'capacity',
        header: () => <span className="block text-right">{t('machines.fields.capacityKg')}</span>,
        cell: ({ row: { original: m } }) => (
          <span className="tabular block text-right">
            {m.capacityKg ? f.number(Number(m.capacityKg)) : '—'}
            <span className="text-muted-foreground block text-xs">
              {m.cycleMinutes ? duration(m.cycleMinutes) : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'next',
        header: t('machines.fields.nextMaintenanceDue'),
        cell: ({ row: { original: m } }) =>
          m.status === 'RETIRED' ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <DueLabel date={m.nextMaintenanceDue} days={daysUntil(m.nextMaintenanceDue)} />
          ),
      },
      {
        id: 'hours',
        header: () => (
          <span className="block text-right">{t('machines.fields.operatingHours')}</span>
        ),
        cell: ({ row: { original: m } }) => (
          <span className="tabular block text-right">{f.number(Number(m.operatingHours))}</span>
        ),
      },
    ],
    [t, f, duration],
  );

  return (
    <>
      <PageHeader
        title={t('machines.title')}
        description={t('machines.description')}
        actions={
          can('machines.create') && (
            <Button onClick={() => setCreating(true)} disabled={branches.length === 0}>
              <PlusIcon /> {t('machines.add')}
            </Button>
          )
        }
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_20rem]">
        <div className="grid content-start gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <BranchSelect
              id="machines-branch"
              value={branchId}
              onChange={(v) =>
                setParams(
                  (p) => {
                    if (v) p.set('branchId', v);
                    else p.delete('branchId');
                    return p;
                  },
                  { replace: true },
                )
              }
              options={branches}
              className="flex items-center gap-2 [&>label]:sr-only"
            />
            <Select
              value={type || ALL}
              onValueChange={(v) => setType(v === ALL ? '' : (v as MachineType))}
            >
              <SelectTrigger className="w-40" aria-label={t('machines.fields.type')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('machines.allTypes')}</SelectItem>
                {MACHINE_TYPES.map((x) => (
                  <SelectItem key={x} value={x}>
                    {t(`production.machineType.${x}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex h-9 items-center gap-2">
              <Switch
                id="machines-retired"
                checked={includeRetired}
                onCheckedChange={setIncludeRetired}
              />
              <Label htmlFor="machines-retired" className="font-normal">
                {t('machines.includeRetired')}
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
              data={list.data ? rows : undefined}
              getRowId={(m) => m.id}
              loading={list.isFetching}
              onRowClick={(m) => void navigate(`/machines/${m.id}`)}
              empty={
                <EmptyState
                  icon={CogIcon}
                  title={t('machines.empty')}
                  description={t('machines.emptyDescription')}
                />
              }
            />
          )}
        </div>

        <Card className="content-start">
          <CardHeader>
            <CardTitle>{t('machines.due.title')}</CardTitle>
            <CardDescription>{t('machines.due.description', { days: DUE_WINDOW_DAYS })}</CardDescription>
          </CardHeader>
          <CardContent>
            {due.isError ? (
              <ErrorState error={due.error} onRetry={() => void due.refetch()} />
            ) : !due.data ? (
              <Skeleton className="h-24" />
            ) : dueRows.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('machines.due.empty')}</p>
            ) : (
              <ul className="grid gap-3">
                {dueRows.map((d) => (
                  <li key={d.machine.id} className="grid gap-1">
                    <Link
                      to={`/machines/${d.machine.id}`}
                      className="text-sm font-medium hover:underline"
                    >
                      {d.machine.code} · {d.machine.name}
                    </Link>
                    <span className="text-muted-foreground text-xs">{d.machine.branch.name}</span>
                    <DueLabel date={d.nextMaintenanceDue} days={d.daysUntilDue} />
                    {d.openMaintenance > 0 && (
                      <span className="text-muted-foreground text-xs">
                        {t('machines.openMaintenance', { count: d.openMaintenance })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {can('machines.create') && (
        <MachineDialog
          open={creating}
          onOpenChange={setCreating}
          branches={branches}
          onSaved={(m) => void navigate(`/machines/${m.id}`)}
        />
      )}
    </>
  );
}
