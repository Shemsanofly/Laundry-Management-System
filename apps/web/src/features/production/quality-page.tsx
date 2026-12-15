import {
  INSPECTION_RESULTS,
  type InspectionDto,
  type InspectionResult,
  type ProductionStatsDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ClipboardCheckIcon, PlusIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Switch } from '@/components/ui/switch';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { OrderStatusBadge, PriorityBadge } from '@/features/ops/badges';
import { todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { InspectionResultBadge } from './badges';
import { BranchSelect } from './common';
import { InspectionDialog } from './inspection-dialog';
import { prodKeys, useBranchOptions } from './queries';
import { useQcOrders } from './utils';

const ALL = 'all';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function shift(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function QualityPage() {
  const { t } = useTranslation();
  const { can, canAny } = useAuth();
  const branches = useBranchOptions();
  const [params, setParams] = useSearchParams();
  const branchId = params.get('branchId') ?? '';
  const [inspecting, setInspecting] = React.useState<{ orderId?: string } | null>(null);
  const canInspect = can('quality.create') && can('orders.view');

  return (
    <>
      <PageHeader
        title={t('quality.title')}
        description={t('quality.description')}
        actions={
          <>
            <BranchSelect
              id="quality-branch"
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
            {canInspect && (
              <Button onClick={() => setInspecting({})}>
                <PlusIcon /> {t('quality.create.button')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-5">
        {canAny(['production.view', 'reports.view']) && (
          <QualityStats branchId={branchId || undefined} />
        )}
        {can('orders.view') && (
          <WaitingOrders
            branchId={branchId || undefined}
            onInspect={canInspect ? (orderId) => setInspecting({ orderId }) : undefined}
          />
        )}
        <InspectionsList branchId={branchId || undefined} />
      </div>
      {canInspect && (
        <InspectionDialog
          open={inspecting !== null}
          onOpenChange={(o) => !o && setInspecting(null)}
          orderId={inspecting?.orderId}
          branchId={branchId || undefined}
        />
      )}
    </>
  );
}

function QualityStats({ branchId }: { branchId?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { tenant } = useSession();
  const to = todayInZone(tenant.settings.timezone);
  const from = shift(to, -29);
  const q = useQuery({
    queryKey: [...prodKeys.stats, { branchId, from, to }],
    queryFn: ({ signal }) =>
      api<ProductionStatsDto>('/production/stats', { signal, query: { branchId, from, to } }),
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-24" />;
  const s = q.data.quality;
  const items: [string, string][] = [
    [t('quality.stats.failureRate'), s.failureRate == null ? '—' : `${s.failureRate}%`],
    [t('quality.stats.inspections'), f.number(s.inspections)],
    [t('quality.stats.failed'), f.number(s.failed)],
    [t('quality.stats.rewashPieces'), f.number(s.rewashPieces)],
    [t('quality.stats.stainedPieces'), f.number(s.stainedPieces)],
    [t('quality.stats.damagedPieces'), f.number(s.damagedPieces)],
  ];
  return (
    <section aria-labelledby="quality-stats">
      <h2 id="quality-stats" className="text-muted-foreground mb-2 text-sm">
        {t('quality.stats.title')}
      </h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {items.map(([label, value]) => (
          // A <dl> allows one wrapping <div> around each term: the card itself.
          <Card key={label} className="gap-0 px-4 py-4">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="tabular text-lg font-semibold">{value}</dd>
          </Card>
        ))}
      </dl>
    </section>
  );
}

function WaitingOrders({
  branchId,
  onInspect,
}: {
  branchId?: string;
  onInspect?: (orderId: string) => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const q = useQcOrders(branchId);
  const rows = q.data?.data ?? [];
  return (
    <Card className="gap-0 p-0">
      <CardHeader className="py-4">
        <CardTitle>{t('quality.waiting.title')}</CardTitle>
        <CardDescription>{t('quality.waiting.description')}</CardDescription>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        {q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <Skeleton className="mx-6 mb-4 h-16" />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground px-6 pb-4 text-sm">{t('quality.waiting.empty')}</p>
        ) : (
          <ul className="divide-y border-t">
            {rows.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 px-6 py-3">
                <div className="min-w-0 flex-1">
                  <Link to={`/orders/${o.id}`} className="font-medium hover:underline">
                    {o.orderNumber}
                  </Link>
                  <span className="text-muted-foreground ml-2 text-sm">{o.customer.name}</span>
                  <span className="text-muted-foreground block text-xs">
                    {o.branch.name} · {t('quality.pieces', { count: o.pieces })}
                    {o.dueAt && ` · ${t('production.queue.due', { date: f.dateTime(o.dueAt) })}`}
                  </span>
                </div>
                <PriorityBadge priority={o.priority} />
                <OrderStatusBadge status={o.status} />
                {onInspect && (
                  <Button size="sm" onClick={() => onInspect(o.id)}>
                    <ClipboardCheckIcon /> {t('quality.waiting.inspect')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {q.data && q.data.meta.total > rows.length && (
          <p className="text-muted-foreground px-6 py-2 text-xs">
            {t('quality.waiting.more', { count: q.data.meta.total - rows.length })}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function InspectionsList({ branchId }: { branchId?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const [result, setResult] = React.useState<InspectionResult | ''>('');
  const [awaiting, setAwaiting] = React.useState(false);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [result, awaiting, from, to, branchId]);

  const query = {
    branchId,
    result: result || undefined,
    awaitingApproval: awaiting || undefined,
    from: from || undefined,
    to: to || undefined,
    page,
    pageSize: 25,
  };
  const list = useQuery({
    queryKey: [...prodKeys.inspections, 'list', query],
    queryFn: ({ signal }) => api<Paginated<InspectionDto>>('/inspections', { signal, query }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<InspectionDto, unknown>[]>(
    () => [
      {
        id: 'order',
        header: t('production.fields.order'),
        cell: ({ row: { original: i } }) => (
          <div>
            <span className="font-medium">{i.order.orderNumber}</span>
            <span className="text-muted-foreground block text-xs">{i.order.customer.name}</span>
          </div>
        ),
      },
      {
        id: 'result',
        header: t('quality.fields.result'),
        cell: ({ row: { original: i } }) => (
          <InspectionResultBadge result={i.result} awaitingApproval={i.awaitingApproval} />
        ),
      },
      {
        id: 'pieces',
        header: () => <span className="block text-right">{t('quality.fields.findings')}</span>,
        cell: ({ row: { original: i } }) => (
          <span className="block text-right text-xs">
            {t('quality.findings', {
              rewash: i.rewashPieces,
              stained: i.stainedPieces,
              damaged: i.damagedPieces,
            })}
            {i.countMatches === false && (
              <span className="text-destructive block">{t('quality.countMismatch')}</span>
            )}
          </span>
        ),
      },
      {
        id: 'inspector',
        header: t('quality.fields.inspector'),
        cell: ({ row: { original: i } }) => (
          <span className="text-xs">
            {i.inspector?.name ?? '—'}
            <span className="text-muted-foreground block">{f.dateTime(i.createdAt)}</span>
          </span>
        ),
      },
    ],
    [t, f],
  );

  return (
    <section aria-labelledby="inspections-heading" className="grid gap-3">
      <h2 id="inspections-heading" className="text-base font-semibold">
        {t('quality.inspections')}
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <Select
          value={result || ALL}
          onValueChange={(v) => setResult(v === ALL ? '' : (v as InspectionResult))}
        >
          <SelectTrigger className="w-36" aria-label={t('quality.fields.result')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('quality.allResults')}</SelectItem>
            {INSPECTION_RESULTS.map((r) => (
              <SelectItem key={r} value={r}>
                {t(`quality.result.${r}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="grid gap-1.5">
          <Label htmlFor="qc-from">{t('production.performance.from')}</Label>
          <Input
            id="qc-from"
            type="date"
            className="w-40"
            value={from}
            max={to || undefined}
            onChange={(e) =>
              (e.target.value === '' || DATE_RE.test(e.target.value)) && setFrom(e.target.value)
            }
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="qc-to">{t('production.performance.to')}</Label>
          <Input
            id="qc-to"
            type="date"
            className="w-40"
            value={to}
            min={from || undefined}
            onChange={(e) =>
              (e.target.value === '' || DATE_RE.test(e.target.value)) && setTo(e.target.value)
            }
          />
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch id="qc-awaiting" checked={awaiting} onCheckedChange={setAwaiting} />
          <Label htmlFor="qc-awaiting" className="font-normal">
            {t('quality.awaitingOnly')}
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
          getRowId={(i) => i.id}
          loading={list.isFetching}
          meta={list.data?.meta}
          onPageChange={setPage}
          onRowClick={(i) => void navigate(`/quality/${i.id}`)}
          empty={
            <EmptyState
              icon={ClipboardCheckIcon}
              title={t('quality.empty')}
              description={t('quality.emptyDescription')}
            />
          }
        />
      )}
    </section>
  );
}
