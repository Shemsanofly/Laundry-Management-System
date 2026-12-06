import {
  BATCH_DELAY_GRACE_MINUTES,
  type BatchStage,
  type BatchSummaryDto,
  type ProductionBoardDto,
  type ProductionForecastDto,
  type QueueOrderDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { FactoryIcon, PlusIcon, ZapIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { PriorityBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { BatchStatusBadge, DelayedBadge, MachineStatusBadge, StageBadge } from './badges';
import { BatchCreateDialog } from './batch-create-dialog';
import { BatchesTab } from './batches-tab';
import { BranchSelect } from './common';
import { PerformanceTab } from './performance-tab';
import { prodKeys, useBoard, useBranchOptions } from './queries';
import { minutesSince, useDuration, useNow } from './utils';

type TabKey = 'board' | 'batches' | 'performance';
const TABS: TabKey[] = ['board', 'batches', 'performance'];

export function ProductionPage() {
  const { t } = useTranslation();
  const { can, canAny } = useAuth();
  const [params, setParams] = useSearchParams();
  const branches = useBranchOptions();
  const tabParam = params.get('tab') as TabKey | null;
  const tab: TabKey = tabParam && TABS.includes(tabParam) ? tabParam : 'board';
  const branchId = params.get('branchId') ?? '';
  const [creating, setCreating] = React.useState<BatchStage | null>(null);

  const set = (next: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader
        title={t('production.title')}
        description={t('production.description')}
        actions={
          <>
            <BranchSelect
              id="prod-branch"
              value={branchId}
              onChange={(v) => set({ branchId: v })}
              options={branches}
              className="flex items-center gap-2 [&>label]:sr-only"
            />
            {can('production.create') && (
              <Button onClick={() => setCreating('WASH')}>
                <PlusIcon /> {t('production.create.button')}
              </Button>
            )}
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'board' ? '' : v })}>
        <TabsList className="mb-4">
          <TabsTrigger value="board">{t('production.tabs.board')}</TabsTrigger>
          <TabsTrigger value="batches">{t('production.tabs.batches')}</TabsTrigger>
          {canAny(['production.view', 'reports.view']) && (
            <TabsTrigger value="performance">{t('production.tabs.performance')}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="board">
          <Board branchId={branchId || undefined} onPlan={(stage) => setCreating(stage)} />
        </TabsContent>
        <TabsContent value="batches">
          <BatchesTab branchId={branchId || undefined} />
        </TabsContent>
        <TabsContent value="performance">
          <PerformanceTab branchId={branchId || undefined} />
        </TabsContent>
      </Tabs>
      {can('production.create') && (
        <BatchCreateDialog
          open={creating !== null}
          onOpenChange={(o) => !o && setCreating(null)}
          branches={branches}
          defaultBranchId={branchId || undefined}
          defaultStage={creating ?? 'WASH'}
        />
      )}
    </>
  );
}

// ── Board ─────────────────────────────────────────────────────────────────

function Board({ branchId, onPlan }: { branchId?: string; onPlan: (stage: BatchStage) => void }) {
  const { t } = useTranslation();
  const board = useBoard(branchId);
  if (board.isError)
    return (
      <ErrorState
        error={board.error}
        onRetry={() => void board.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  if (!board.data)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label={t('common.loading')}>
        <Skeleton className="h-28" />
        <Skeleton className="h-48" />
        <Skeleton className="h-72" />
      </div>
    );
  const data = board.data;
  return (
    <div className="grid gap-6">
      <Today data={data} />
      <MachinesStrip data={data} />
      <section aria-labelledby="queues-title" className="grid gap-3">
        <h2 id="queues-title" className="text-base font-semibold">
          {t('production.queues.title')}
        </h2>
        <div className="grid gap-4 lg:grid-cols-3">
          {(['WASH', 'DRY', 'IRON'] as const).map((stage) => (
            <QueueColumn
              key={stage}
              stage={stage}
              orders={data.queues[stage === 'WASH' ? 'wash' : stage === 'DRY' ? 'dry' : 'iron']}
              planned={data.batches.filter((b) => b.stage === stage && b.status === 'PLANNED')}
              onPlan={() => onPlan(stage)}
            />
          ))}
        </div>
      </section>
      <Forecast branchId={branchId} />
    </div>
  );
}

function Today({ data }: { data: ProductionBoardDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const today = data.today;
  const pct = today.targetPercent;
  return (
    <Card>
      <CardContent className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr] sm:items-center">
        <div className="grid gap-2">
          <p className="text-muted-foreground text-[13px]">{t('production.today.washed')}</p>
          <p className="tabular text-2xl font-semibold tracking-tight">
            {t('production.kg', { value: f.number(Number(today.kgWashed)) })}
            {today.targetKg && (
              <span className="text-muted-foreground ml-2 text-sm font-normal">
                {t('production.today.ofTarget', {
                  target: f.number(Number(today.targetKg)),
                })}
              </span>
            )}
          </p>
          {pct != null ? (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, pct)}
              aria-label={t('production.today.progress', { percent: pct })}
              className="bg-muted h-2.5 overflow-hidden rounded-full"
            >
              <div
                className={cn(
                  'h-full rounded-full transition-[width] motion-reduce:transition-none',
                  pct >= 100 ? 'bg-success' : 'bg-primary',
                )}
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">{t('production.today.noTarget')}</p>
          )}
          {pct != null && (
            <p className="text-muted-foreground text-xs">
              {t('production.today.percent', { percent: pct })}
            </p>
          )}
        </div>
        <div>
          <p className="text-muted-foreground text-[13px]">{t('production.today.batches')}</p>
          <p className="tabular text-xl font-semibold">{f.number(today.batchesCompleted)}</p>
        </div>
        <div>
          <p className="text-muted-foreground text-[13px]">{t('production.today.rewash')}</p>
          <p
            className={cn(
              'tabular text-xl font-semibold',
              today.rewashBatches > 0 && 'dark:text-warning text-[oklch(0.5_0.12_65)]',
            )}
          >
            {f.number(today.rewashBatches)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function RunningTime({ batch, now }: { batch: BatchSummaryDto; now: number }) {
  const { t } = useTranslation();
  const duration = useDuration();
  const elapsed = minutesSince(batch.startedAt, now);
  const expected = batch.expectedMinutes;
  const pct = elapsed != null && expected ? Math.min(100, (elapsed / expected) * 100) : null;
  const late =
    batch.isDelayed ||
    (elapsed != null && expected != null && elapsed > expected + BATCH_DELAY_GRACE_MINUTES);
  return (
    <div className="grid gap-1">
      <p className="tabular text-xs">
        {expected
          ? t('production.running.elapsedOf', {
              elapsed: duration(elapsed),
              expected: duration(expected),
            })
          : t('production.running.elapsed', { elapsed: duration(elapsed) })}
      </p>
      {pct != null && (
        <div className="bg-muted h-1.5 overflow-hidden rounded-full" aria-hidden>
          <div
            className={cn('h-full', late ? 'bg-destructive' : 'bg-primary')}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      {late && <DelayedBadge />}
    </div>
  );
}

function MachinesStrip({ data }: { data: ProductionBoardDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const now = useNow();
  const running = new Map(
    data.batches.filter((b) => b.status === 'RUNNING' && b.machine).map((b) => [b.machine!.id, b]),
  );
  return (
    <section aria-labelledby="machines-title" className="grid gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="machines-title" className="text-base font-semibold">
          {t('production.machines.title')}
        </h2>
        <p className="text-muted-foreground text-xs">
          {t('production.machines.available', {
            available: data.machines.filter((m) => m.isAvailable).length,
            total: data.machines.length,
          })}
        </p>
      </div>
      {data.machines.length === 0 ? (
        <Card>
          <EmptyState
            icon={FactoryIcon}
            title={t('production.machines.empty')}
            description={t('production.machines.emptyDescription')}
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/machines">{t('production.machines.manage')}</Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.machines.map((m) => {
            const b = running.get(m.id);
            return (
              <li key={m.id}>
                <Card className={cn('h-full', b?.isDelayed && 'border-destructive/60')}>
                  <CardContent className="grid gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {m.code}{' '}
                          <span className="text-muted-foreground font-normal">{m.name}</span>
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {t(`production.machineType.${m.type}`)}
                          {m.capacityKg &&
                            ` · ${t('production.kg', { value: f.number(Number(m.capacityKg)) })}`}
                        </p>
                      </div>
                      <MachineStatusBadge status={m.status} busy={Boolean(m.currentBatch)} />
                    </div>
                    {b ? (
                      <div className="grid gap-1.5">
                        <Link
                          to={`/production/batches/${b.id}`}
                          className="text-primary text-sm font-medium hover:underline"
                        >
                          {b.batchNumber}
                        </Link>
                        <p className="text-muted-foreground text-xs">
                          {b.operator?.name ?? t('production.noOperator')}
                          {b.weightKg &&
                            ` · ${t('production.kg', { value: f.number(Number(b.weightKg)) })}`}
                        </p>
                        <RunningTime batch={b} now={now} />
                      </div>
                    ) : (
                      <p className="text-muted-foreground text-xs">
                        {m.isAvailable ? t('production.machines.idle') : '—'}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function QueueColumn({
  stage,
  orders,
  planned,
  onPlan,
}: {
  stage: BatchStage;
  orders: QueueOrderDto[];
  planned: BatchSummaryDto[];
  onPlan: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const totalKg = orders.reduce((n, o) => n + Number(o.estimatedKg), 0);
  const headingId = `queue-${stage}`;
  return (
    <Card className="flex flex-col gap-0 p-0">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <h3 id={headingId} className="text-sm font-semibold">
            {t(`production.queues.${stage}`)}
          </h3>
          <p className="text-muted-foreground text-xs">
            {t('production.queues.summary', {
              count: orders.length,
              kg: f.number(Math.round(totalKg)),
            })}
          </p>
        </div>
        {can('production.create') && orders.length > 0 && (
          <Button size="sm" variant="outline" onClick={onPlan}>
            <PlusIcon /> {t('production.queues.plan')}
          </Button>
        )}
      </div>
      {planned.length > 0 && (
        <div className="bg-muted/40 border-b px-4 py-2">
          <p className="text-muted-foreground mb-1 text-xs font-medium">
            {t('production.queues.planned')}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {planned.map((b) => (
              <li key={b.id}>
                <Link
                  to={`/production/batches/${b.id}`}
                  className="bg-card hover:bg-muted inline-flex min-h-8 items-center gap-1 rounded-md border px-2 text-xs"
                >
                  {b.batchNumber}
                  {b.machine && <span className="text-muted-foreground">· {b.machine.code}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {orders.length === 0 ? (
        <p className="text-muted-foreground px-4 py-6 text-center text-sm">
          {t('production.queues.empty')}
        </p>
      ) : (
        <ul aria-labelledby={headingId} className="max-h-[28rem] divide-y overflow-y-auto">
          {orders.map((o) => (
            <li key={o.id} className="grid gap-0.5 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Link to={`/orders/${o.id}`} className="font-medium hover:underline">
                  {o.orderNumber}
                </Link>
                <PriorityBadge priority={o.priority} />
                {o.isExpress && (
                  <Badge variant="warning">
                    <ZapIcon aria-hidden /> {t('production.express')}
                  </Badge>
                )}
                {o.isOverdue && <Badge variant="destructive">{t('production.overdue')}</Badge>}
                {o.status === 'REWASH_REQUIRED' && (
                  <Badge variant="warning">{t('orderStatus.REWASH_REQUIRED')}</Badge>
                )}
              </div>
              <p className="text-muted-foreground text-xs">
                {o.customer.name} ·{' '}
                {t('production.queue.piecesKg', {
                  pieces: f.number(o.pieces),
                  kg: f.number(Number(o.estimatedKg)),
                })}
                {o.dueAt && ` · ${t('production.queue.due', { date: f.dateTime(o.dueAt) })}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Forecast({ branchId }: { branchId?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const q = useQuery({
    queryKey: prodKeys.forecast(branchId),
    queryFn: ({ signal }) =>
      api<ProductionForecastDto>('/production/forecast', {
        signal,
        query: { branchId, days: 7 },
      }),
  });
  if (!q.data) return null;
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>{t('production.forecast.title')}</CardTitle>
          <CardDescription>
            {t('production.forecast.description', {
              hours: q.data.workingMinutesPerDay / 60,
            })}
          </CardDescription>
        </div>
        <Badge variant="warning">{t('production.forecast.estimate')}</Badge>
      </CardHeader>
      <CardContent className="-mx-6 overflow-x-auto pb-0">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-6">{t('production.forecast.day')}</TableHead>
              <TableHead className="text-right">{t('production.forecast.collections')}</TableHead>
              <TableHead className="text-right">{t('production.forecast.due')}</TableHead>
              <TableHead className="text-right">{t('production.forecast.capacity')}</TableHead>
              <TableHead className="pr-6 text-right">{t('production.forecast.load')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.days.map((d) => (
              <TableRow key={d.date}>
                <TableCell className="pl-6">{f.date(d.date)}</TableCell>
                <TableCell className="tabular text-right">
                  {t('production.forecast.ordersKg', {
                    count: d.collectionOrders,
                    kg: f.number(Math.round(Number(d.collectionKg))),
                  })}
                </TableCell>
                <TableCell className="tabular text-right">
                  {t('production.forecast.ordersKg', {
                    count: d.dueOrders,
                    kg: f.number(Math.round(Number(d.dueKg))),
                  })}
                </TableCell>
                <TableCell className="tabular text-right">
                  {t('production.kg', { value: f.number(Math.round(Number(d.washerCapacityKg))) })}
                </TableCell>
                <TableCell
                  className={cn(
                    'tabular pr-6 text-right font-medium',
                    d.loadPercent != null && d.loadPercent > 100 && 'text-destructive',
                  )}
                >
                  {d.loadPercent != null ? (
                    <>
                      {`${d.loadPercent}%`}
                      {d.loadPercent > 100 && (
                        <span className="sr-only"> {t('production.forecast.over')}</span>
                      )}
                    </>
                  ) : (
                    '—'
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** Compact batch line used by lists on other production screens. */
export function BatchLine({ b }: { b: BatchSummaryDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => void navigate(`/production/batches/${b.id}`)}
      className="hover:bg-muted/60 flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left"
    >
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">{b.batchNumber}</span>
        <StageBadge stage={b.stage} />
        <BatchStatusBadge status={b.status} delayed={b.isDelayed} />
      </span>
      <span className="text-muted-foreground text-xs">
        {b.weightKg ? t('production.kg', { value: f.number(Number(b.weightKg)) }) : '—'} ·{' '}
        {f.dateTime(b.completedAt ?? b.startedAt ?? b.createdAt)}
      </span>
    </button>
  );
}
