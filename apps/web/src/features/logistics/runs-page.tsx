import {
  RUN_STATUSES,
  type RunDetailDto,
  type RunStatus,
  type RunSummaryDto,
} from '@linenflow/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  CalendarIcon,
  CarIcon,
  ChevronRightIcon,
  PlusIcon,
  RouteIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useSavedCopyTime, withSavedCopy } from '@/features/offline/saved-copy';
import { RunStatusBadge } from '@/features/ops/badges';
import { opsKeys, todayInZone, useDrivers } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PlanRunDialog } from './plan-run-dialog';
import { useDayFormatter } from './utils';

const ALL = '__all';

export function RunsPage() {
  const { can } = useAuth();
  // Drivers see only their own runs (the API scopes them); give them a simpler, touch-first view.
  return can('logistics.view') ? <DispatchRuns /> : <MyRuns />;
}

function Progress({ run, className }: { run: RunSummaryDto; className?: string }) {
  const { t } = useTranslation();
  const pct = run.stopCount ? Math.round((run.completedStops / run.stopCount) * 100) : 0;
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div
        className="bg-muted h-1.5 w-20 overflow-hidden rounded-full"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={run.stopCount}
        aria-valuenow={run.completedStops}
        aria-label={t('logistics.fields.progress')}
      >
        <div className="bg-primary h-full rounded-full" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-muted-foreground tabular text-xs">
        {t('logistics.stopsDone', { done: run.completedStops, total: run.stopCount })}
      </span>
    </div>
  );
}

function DispatchRuns() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const navigate = useNavigate();
  const day = useDayFormatter();
  const drivers = useDrivers();
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [status, setStatus] = React.useState<string>(ALL);
  const [driverId, setDriverId] = React.useState<string>(ALL);
  const [planOpen, setPlanOpen] = React.useState(false);

  const query = useQuery({
    queryKey: [...opsKeys.runs, 'list', { from, to, status, driverId }],
    queryFn: ({ signal }) =>
      api<{ data: RunSummaryDto[] }>('/runs', {
        signal,
        query: {
          from: from || undefined,
          to: to || undefined,
          status: status === ALL ? undefined : status,
          driverId: driverId === ALL ? undefined : driverId,
        },
      }).then((r) => r.data),
    placeholderData: (prev) => prev,
  });

  const filtersActive = Boolean(from || to) || status !== ALL || driverId !== ALL;
  const clear = () => {
    setFrom('');
    setTo('');
    setStatus(ALL);
    setDriverId(ALL);
  };

  const columns = React.useMemo<ColumnDef<RunSummaryDto, unknown>[]>(
    () => [
      {
        id: 'run',
        header: t('logistics.fields.run'),
        cell: ({ row: { original: r } }) => (
          <div>
            <div className="font-medium">{r.runNumber}</div>
            {r.notes && (
              <div className="text-muted-foreground max-w-56 truncate text-xs">{r.notes}</div>
            )}
          </div>
        ),
      },
      {
        id: 'date',
        header: t('logistics.fields.date'),
        cell: ({ row }) => <span className="tabular">{day(row.original.scheduledDate)}</span>,
      },
      {
        id: 'driver',
        header: t('logistics.fields.driver'),
        cell: ({ row }) => row.original.driver.name,
      },
      {
        id: 'vehicle',
        header: t('logistics.fields.vehicle'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.vehicle?.registration ?? t('logistics.noVehicle')}
          </span>
        ),
      },
      {
        id: 'branch',
        header: t('logistics.fields.branch'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.branch.name}</span>
        ),
      },
      {
        id: 'progress',
        header: t('logistics.fields.progress'),
        cell: ({ row }) => <Progress run={row.original} />,
      },
      {
        id: 'status',
        header: t('logistics.fields.status'),
        cell: ({ row }) => <RunStatusBadge status={row.original.status} />,
      },
    ],
    [t, day],
  );

  return (
    <>
      <PageHeader
        title={t('logistics.title')}
        description={t('logistics.description')}
        actions={
          <>
            {can('vehicles.view') && (
              <Button asChild variant="outline">
                <Link to="/logistics/vehicles">
                  <CarIcon /> {t('logistics.vehicles.title')}
                </Link>
              </Button>
            )}
            {can('logistics.create') && (
              <Button onClick={() => setPlanOpen(true)}>
                <PlusIcon /> {t('logistics.plan.open')}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-end">
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <div className="grid gap-1.5">
            <Label htmlFor="runs-from" className="text-muted-foreground text-xs">
              {t('logistics.filters.from')}
            </Label>
            <Input
              id="runs-from"
              type="date"
              className="sm:w-40"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="runs-to" className="text-muted-foreground text-xs">
              {t('logistics.filters.to')}
            </Label>
            <Input
              id="runs-to"
              type="date"
              className="sm:w-40"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="sm:w-40" aria-label={t('logistics.fields.status')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('logistics.filters.anyStatus')}</SelectItem>
              {RUN_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`runStatus.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {drivers.data && (
            <Select value={driverId} onValueChange={setDriverId}>
              <SelectTrigger className="sm:w-44" aria-label={t('logistics.fields.driver')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('logistics.filters.anyDriver')}</SelectItem>
                {drivers.data.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <XIcon /> {t('common.clearFilters')}
          </Button>
        )}
      </div>

      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={query.data}
          getRowId={(r) => r.id}
          loading={query.isFetching}
          onRowClick={(r) => void navigate(`/logistics/runs/${r.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('logistics.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={RouteIcon}
                title={t('logistics.empty')}
                description={t('logistics.emptyDescription')}
              />
            )
          }
        />
      )}

      {can('logistics.create') && <PlanRunDialog open={planOpen} onOpenChange={setPlanOpen} />}
    </>
  );
}

const ACTIVE: RunStatus[] = ['IN_PROGRESS', 'PLANNED'];

/** Driver view: today's and upcoming runs first, as large cards; recent runs below. */
function MyRuns() {
  const { t } = useTranslation();
  const { tenant, user } = useSession();
  const qc = useQueryClient();
  const f = useFormatters();
  const day = useDayFormatter();
  const today = todayInZone(tenant.settings.timezone);
  const listKey = [...opsKeys.runs, 'list', 'mine'] as const;
  const query = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      withSavedCopy(user.id, listKey, () =>
        api<{ data: RunSummaryDto[] }>('/runs', { signal }).then((r) => r.data),
      ),
    networkMode: 'offlineFirst',
  });
  const savedCopyAt = useSavedCopyTime(user.id, listKey);

  // Keep today's and upcoming runs on the phone, so they open without a connection.
  const activeIds = (query.data ?? [])
    .filter((r) => ACTIVE.includes(r.status))
    .map((r) => r.id)
    .join(',');
  React.useEffect(() => {
    if (!activeIds || !navigator.onLine) return;
    for (const runId of activeIds.split(',')) {
      void qc.prefetchQuery({
        queryKey: opsKeys.run(runId),
        queryFn: () =>
          withSavedCopy(user.id, opsKeys.run(runId), () => api<RunDetailDto>(`/runs/${runId}`)),
      });
    }
  }, [activeIds, qc, user.id]);

  const runs = query.data ?? [];
  const active = runs
    .filter((r) => ACTIVE.includes(r.status))
    .sort(
      (a, b) =>
        ACTIVE.indexOf(a.status) - ACTIVE.indexOf(b.status) ||
        a.scheduledDate.localeCompare(b.scheduledDate),
    );
  const recent = runs.filter((r) => !ACTIVE.includes(r.status)).slice(0, 10);

  const card = (r: RunSummaryDto) => (
    <li key={r.id}>
      <Link
        to={`/logistics/runs/${r.id}`}
        className="focus-visible:ring-ring/40 block rounded-xl focus-visible:outline-none focus-visible:ring-[3px]"
      >
        <Card className="active:bg-muted/50 transition-shadow hover:shadow-md">
          <CardContent className="flex items-center gap-4">
            <div className="bg-accent text-accent-foreground flex size-12 shrink-0 items-center justify-center rounded-lg">
              <RouteIcon className="size-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">{r.runNumber}</span>
                <RunStatusBadge status={r.status} />
              </div>
              <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-sm">
                <CalendarIcon className="size-3.5" />
                {r.scheduledDate.slice(0, 10) === today
                  ? t('logistics.today')
                  : day(r.scheduledDate)}
                {r.vehicle && (
                  <>
                    <CarIcon className="ml-1 size-3.5" /> {r.vehicle.registration}
                  </>
                )}
              </p>
              <Progress run={r} className="mt-2" />
            </div>
            <ChevronRightIcon className="text-muted-foreground size-5 shrink-0" />
          </CardContent>
        </Card>
      </Link>
    </li>
  );

  return (
    <>
      <PageHeader title={t('logistics.mine.title')} description={t('logistics.mine.description')} />
      {savedCopyAt && (
        <p
          role="status"
          className="bg-warning/15 dark:text-warning mb-4 rounded-lg px-4 py-3 text-sm text-[oklch(0.45_0.12_65)]"
        >
          {t('offline.savedCopy', { time: f.dateTime(new Date(savedCopyAt)) })}
        </p>
      )}
      {query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : query.isLoading ? (
        <div className="grid gap-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : (
        <div className="grid gap-6">
          <section aria-labelledby="my-active">
            <h2 id="my-active" className="text-muted-foreground mb-2 text-sm font-medium">
              {t('logistics.mine.active')}
            </h2>
            {active.length ? (
              <ul className="grid gap-3">{active.map(card)}</ul>
            ) : (
              <Card>
                <EmptyState
                  icon={RouteIcon}
                  title={t('logistics.mine.empty')}
                  description={t('logistics.mine.emptyDescription')}
                />
              </Card>
            )}
          </section>
          {recent.length > 0 && (
            <section aria-labelledby="my-recent">
              <h2 id="my-recent" className="text-muted-foreground mb-2 text-sm font-medium">
                {t('logistics.mine.recent')}
              </h2>
              <ul className="grid gap-3">{recent.map(card)}</ul>
            </section>
          )}
        </div>
      )}
    </>
  );
}
