import type {
  BatchCostDetailDto,
  BatchCostDto,
  BatchCostListDto,
  CostBasis,
  CostComponentDto,
  CostPerKgDto,
  CustomerProfitabilityDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { InfoIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useDayFormatters } from './chart-theme';
import { CustomerCell, Kpi, NoData } from './report-views';

const TZS = 'TZS';
const num = (s: string | null | undefined) => (s == null ? 0 : Number(s));

const BASIS_VARIANT: Record<CostBasis, 'success' | 'info' | 'warning' | 'secondary' | 'outline'> = {
  MEASURED: 'success',
  CALCULATED: 'info',
  ESTIMATED: 'warning',
  ALLOCATED: 'secondary',
  MISSING: 'outline',
};

/** Colours of the basis bar; each segment is also labelled in text. */
const BASIS_COLOR: Record<Exclude<CostBasis, 'MISSING'>, string> = {
  MEASURED: 'var(--success)',
  CALCULATED: 'var(--info)',
  ESTIMATED: 'var(--warning)',
  ALLOCATED: 'var(--muted-foreground)',
};

export function BasisBadge({ basis }: { basis: CostBasis }) {
  const { t } = useTranslation();
  return (
    <Badge variant={BASIS_VARIANT[basis]} title={t(`costing.basisHelp.${basis}`)}>
      {t(`costing.basis.${basis}`)}
    </Badge>
  );
}

/** Explains the five bases once per report, so badges never stand alone. */
function BasisKey() {
  const { t } = useTranslation();
  return (
    <details className="text-muted-foreground rounded-lg border px-3 py-2 text-xs">
      <summary className="text-foreground flex cursor-pointer items-center gap-1.5 text-[13px] font-medium">
        <InfoIcon className="size-3.5" aria-hidden /> {t('costing.basisKey')}
      </summary>
      <dl className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {(['MEASURED', 'CALCULATED', 'ESTIMATED', 'ALLOCATED', 'MISSING'] as const).map((b) => (
          <div key={b} className="flex items-start gap-2">
            <dt className="shrink-0">
              <BasisBadge basis={b} />
            </dt>
            <dd>{t(`costing.basisHelp.${b}`)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** One horizontal bar split by basis: how much of a total rests on measurements. */
function BasisBar({ byBasis, total }: { byBasis: CostPerKgDto['byBasis']; total: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const parts = (
    [
      ['MEASURED', byBasis.measured],
      ['CALCULATED', byBasis.calculated],
      ['ESTIMATED', byBasis.estimated],
      ['ALLOCATED', byBasis.allocated],
    ] as const
  ).filter(([, v]) => num(v) > 0);
  const sum = num(total);
  if (sum <= 0) return null;
  const label = parts.map(([k, v]) => `${t(`costing.basis.${k}`)} ${f.money(v, TZS)}`).join(', ');
  return (
    <div className="grid gap-2">
      <div
        role="img"
        aria-label={t('costing.basisBarLabel', { parts: label })}
        className="bg-muted flex h-3 overflow-hidden rounded-full"
      >
        {parts.map(([k, v]) => (
          <div key={k} style={{ width: `${(num(v) / sum) * 100}%`, background: BASIS_COLOR[k] }} />
        ))}
      </div>
      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-hidden>
        {parts.map(([k, v]) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: BASIS_COLOR[k] }} />
            {t(`costing.basis.${k}`)}
            <span className="text-foreground tabular font-medium">{f.money(v, TZS)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Quantity({ c }: { c: CostComponentDto }) {
  const { t } = useTranslation();
  if (c.quantity == null || c.unit == null) return null;
  return <>{t(`costing.unit.${c.unit}`, { value: Number(c.quantity).toLocaleString() })}</>;
}

function ComponentAmount({ c }: { c: CostComponentDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (c.amount != null) return <>{f.money(c.amount, TZS)}</>;
  return <span className="text-muted-foreground">{t('costing.notRecorded')}</span>;
}

/** The workspace tariffs are needed to cost a measured quantity; point there when missing. */
function RateMissingHint({ components }: { components: CostComponentDto[] }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const missing = components.filter((c) => c.rateMissing);
  if (!missing.length) return null;
  return (
    <p role="note" className="text-muted-foreground text-xs">
      {t('costing.rateMissing', {
        components: missing.map((c) => t(`costing.component.${c.key}`)).join(', '),
      })}{' '}
      {can('settings.edit') && (
        <Link to="/settings" className="text-primary underline-offset-2 hover:underline">
          {t('costing.setTariffs')}
        </Link>
      )}
    </p>
  );
}

// ── Cost per kg ───────────────────────────────────────────────────────────

export function CostPerKgReport({ data }: { data: CostPerKgDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const kg = num(data.kgProcessed);
  const hasCost = num(data.totalCost) > 0;
  if (kg === 0 && !hasCost && num(data.revenue) === 0)
    return <NoData title={t('costing.perKg.empty')} />;

  return (
    <div className="grid gap-6">
      <section
        aria-label={t('costing.perKg.summary')}
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Kpi
          label={t('costing.perKg.kgProcessed')}
          value={t('reports.kg', { value: f.number(kg) })}
          hint={t('costing.perKg.washBatches', { count: data.washBatches })}
        />
        <Kpi
          label={t('costing.perKg.costPerKg')}
          value={data.costPerKg ? f.money(data.costPerKg, TZS) : '—'}
          hint={t('costing.perKg.totalCost', { amount: f.money(data.totalCost, TZS) })}
        />
        <Kpi
          label={t('costing.perKg.revenuePerKg')}
          value={data.revenuePerKg ? f.money(data.revenuePerKg, TZS) : '—'}
          hint={t('costing.perKg.revenue', { amount: f.money(data.revenue, TZS) })}
        />
        <Kpi
          label={t('costing.perKg.marginPerKg')}
          value={data.marginPerKg ? f.money(data.marginPerKg, TZS) : '—'}
          tone={num(data.marginPerKg) < 0 ? 'danger' : undefined}
          hint={
            data.measuredPercent != null
              ? t('costing.perKg.measuredPercent', { value: data.measuredPercent })
              : undefined
          }
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>{t('costing.perKg.breakdown')}</CardTitle>
          <CardDescription>
            {t('reports.periodLabel', { from: d.longDay(data.from), to: d.longDay(data.to) })}
            {data.branch && ` · ${data.branch.name}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <BasisBar byBasis={data.byBasis} total={data.totalCost} />
          <div className="-mx-6 overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-6">{t('costing.componentLabel')}</TableHead>
                  <TableHead>{t('costing.basisLabel')}</TableHead>
                  <TableHead>{t('costing.source')}</TableHead>
                  <TableHead className="text-right">{t('costing.quantity')}</TableHead>
                  <TableHead className="text-right">{t('costing.amount')}</TableHead>
                  <TableHead className="pr-6 text-right">{t('costing.perKgShort')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.components.map((c) => (
                  <TableRow key={c.key}>
                    <TableCell className="pl-6 font-medium">
                      {t(`costing.component.${c.key}`)}
                      {c.allocatedAmount && (
                        <span className="text-muted-foreground block text-xs font-normal">
                          {t('costing.perKg.allocatedPart', {
                            amount: f.money(c.allocatedAmount, TZS),
                          })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <BasisBadge basis={c.basis} />
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {t(`costing.sourceName.${c.source}`)}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      <Quantity c={c} />
                    </TableCell>
                    <TableCell className="tabular text-right">
                      <ComponentAmount c={c} />
                    </TableCell>
                    <TableCell className="tabular pr-6 text-right">
                      {c.amount != null && kg > 0 ? f.money(num(c.amount) / kg, TZS) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <tfoot className="bg-muted/40 border-t">
                <TableRow className="font-medium">
                  <TableCell className="pl-6" colSpan={4}>
                    {t('costing.total')}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {f.money(data.totalCost, TZS)}
                  </TableCell>
                  <TableCell className="tabular pr-6 text-right">
                    {data.costPerKg ? f.money(data.costPerKg, TZS) : '—'}
                  </TableCell>
                </TableRow>
              </tfoot>
            </Table>
          </div>
          <RateMissingHint components={data.components} />
          {(data.pendingExpenses > 0 || data.otherCurrencyInvoices > 0 || kg === 0) && (
            <ul className="text-muted-foreground grid list-disc gap-1 pl-5 text-xs">
              {kg === 0 && <li>{t('costing.perKg.noKg')}</li>}
              {data.pendingExpenses > 0 && (
                <li>{t('costing.perKg.pendingExpenses', { count: data.pendingExpenses })}</li>
              )}
              {data.otherCurrencyInvoices > 0 && (
                <li>{t('costing.perKg.otherCurrency', { count: data.otherCurrencyInvoices })}</li>
              )}
            </ul>
          )}
        </CardContent>
      </Card>
      <BasisKey />
    </div>
  );
}

// ── Batch costs ───────────────────────────────────────────────────────────

function ComponentCell({ row, k }: { row: BatchCostDto; k: CostComponentDto['key'] }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const c = row.components.find((x) => x.key === k);
  if (!c || c.amount == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      {f.money(c.amount, TZS)}
      {c.basis !== 'MEASURED' && (
        <abbr
          title={t(`costing.basis.${c.basis}`)}
          className={cn(
            'text-[10px] font-semibold no-underline',
            c.basis === 'ESTIMATED' ? 'dark:text-warning text-[oklch(0.5_0.12_65)]' : 'text-info',
          )}
        >
          {t(`costing.basisShort.${c.basis}`)}
        </abbr>
      )}
    </span>
  );
}

export function BatchCostsReport({
  data,
  onPageChange,
}: {
  data: BatchCostListDto;
  onPageChange: (page: number) => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const [openId, setOpenId] = React.useState<string | null>(null);

  const columns = React.useMemo<ColumnDef<BatchCostDto, unknown>[]>(
    () => [
      {
        id: 'batch',
        header: t('costing.batches.batch'),
        cell: ({ row: { original: r } }) => (
          <div>
            <span className="font-medium">{r.batch.batchNumber}</span>
            {r.batch.isRewash && (
              <Badge variant="warning" className="ml-1.5">
                {t('costing.batches.rewash')}
              </Badge>
            )}
            <span className="text-muted-foreground block text-xs">
              {t(`costing.stage.${r.batch.stage}`)} · {r.batch.branch.code}
              {r.batch.machine && ` · ${r.batch.machine.code}`}
            </span>
          </div>
        ),
      },
      {
        id: 'completed',
        header: t('costing.batches.completed'),
        cell: ({ row: { original: r } }) => (
          <span className="text-muted-foreground text-xs">{f.dateTime(r.batch.completedAt)}</span>
        ),
      },
      {
        id: 'weight',
        header: () => <span className="block text-right">{t('costing.batches.weight')}</span>,
        cell: ({ row: { original: r } }) => (
          <span className="tabular block text-right">
            {r.weightKg ? t('reports.kg', { value: f.number(num(r.weightKg)) }) : '—'}
          </span>
        ),
      },
      ...(['CHEMICALS', 'ELECTRICITY', 'WATER'] as const).map(
        (k): ColumnDef<BatchCostDto, unknown> => ({
          id: k,
          header: () => <span className="block text-right">{t(`costing.component.${k}`)}</span>,
          cell: ({ row: { original: r } }) => (
            <span className="tabular block text-right">
              <ComponentCell row={r} k={k} />
            </span>
          ),
        }),
      ),
      {
        id: 'total',
        header: () => <span className="block text-right">{t('costing.total')}</span>,
        cell: ({ row: { original: r } }) => (
          <span className="tabular block text-right font-medium">{f.money(r.totalCost, TZS)}</span>
        ),
      },
      {
        id: 'perKg',
        header: () => <span className="block text-right">{t('costing.perKgShort')}</span>,
        cell: ({ row: { original: r } }) => (
          <span className="tabular block text-right">
            {r.costPerKg ? f.money(r.costPerKg, TZS) : '—'}
          </span>
        ),
      },
    ],
    [t, f],
  );

  if (!data.data.length && data.meta.page === 1)
    return <NoData title={t('costing.batches.empty')} />;

  const tot = data.totals;
  return (
    <div className="grid gap-6">
      <section aria-label={t('costing.batches.summary')} className="grid gap-4 sm:grid-cols-3">
        <Kpi
          label={t('costing.batches.count')}
          value={f.number(tot.batches)}
          hint={t('reports.kg', { value: f.number(num(tot.weightKg)) })}
        />
        <Kpi label={t('costing.batches.totalCost')} value={f.money(tot.totalCost, TZS)} />
        <Kpi
          label={t('costing.perKg.costPerKg')}
          value={tot.costPerKg ? f.money(tot.costPerKg, TZS) : '—'}
        />
      </section>
      <Card>
        <CardContent>
          <BasisBar byBasis={tot.byBasis} total={tot.totalCost} />
        </CardContent>
      </Card>
      <DataTable
        columns={columns}
        data={data.data}
        getRowId={(r) => r.batch.id}
        meta={data.meta}
        onPageChange={onPageChange}
        onRowClick={(r) => setOpenId(r.batch.id)}
      />
      <p className="text-muted-foreground text-xs">{t('costing.batches.labourNote')}</p>
      <BasisKey />
      <BatchCostDialog id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function BatchCostDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const q = useQuery({
    queryKey: [...opsKeys.reports, 'batch-cost', id],
    queryFn: ({ signal }) => api<BatchCostDetailDto>(`/costing/batches/${id}`, { signal }),
    enabled: !!id,
  });
  const r = q.data;
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {r ? t('costing.batches.detailTitle', { number: r.batch.batchNumber }) : '…'}
          </DialogTitle>
          <DialogDescription>
            {r &&
              [
                t(`costing.stage.${r.batch.stage}`),
                r.batch.branch.name,
                r.batch.machine?.name,
                r.batch.durationMinutes != null &&
                  t('costing.batches.duration', { minutes: r.batch.durationMinutes }),
              ]
                .filter(Boolean)
                .join(' · ')}
          </DialogDescription>
        </DialogHeader>
        {q.isError && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {!r && !q.isError && <Skeleton className="h-64" />}
        {r && (
          <div className="grid gap-5 text-sm">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('costing.componentLabel')}</TableHead>
                  <TableHead>{t('costing.basisLabel')}</TableHead>
                  <TableHead className="text-right">{t('costing.quantity')}</TableHead>
                  <TableHead className="text-right">{t('costing.amount')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.components.map((c) => (
                  <TableRow key={c.key}>
                    <TableCell className="font-medium">{t(`costing.component.${c.key}`)}</TableCell>
                    <TableCell>
                      <BasisBadge basis={c.basis} />
                    </TableCell>
                    <TableCell className="tabular text-right">
                      <Quantity c={c} />
                    </TableCell>
                    <TableCell className="tabular text-right">
                      <ComponentAmount c={c} />
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-medium hover:bg-transparent">
                  <TableCell colSpan={3}>
                    {t('costing.total')}
                    {r.costPerKg && (
                      <span className="text-muted-foreground ml-2 text-xs font-normal">
                        {t('costing.batches.perKgValue', { amount: f.money(r.costPerKg, TZS) })}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="tabular text-right">{f.money(r.totalCost, TZS)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <RateMissingHint components={r.components} />

            <section className="grid gap-2">
              <h3 className="font-medium">{t('costing.batches.consumption')}</h3>
              {r.consumption.length ? (
                <ul className="divide-y rounded-lg border">
                  {r.consumption.map((c) => (
                    <li key={c.item.id} className="flex justify-between gap-3 px-3 py-2">
                      <span>
                        {c.item.name}
                        <span className="text-muted-foreground ml-1.5 text-xs">
                          {t('costing.batches.consumed', {
                            quantity: Number(c.quantity).toLocaleString(),
                            unit: t(`costing.stockUnit.${c.unit}`, { defaultValue: c.unit }),
                            cost: f.money(c.unitCost, TZS),
                          })}
                        </span>
                      </span>
                      <span className="tabular">{f.money(c.totalCost, TZS)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-xs">
                  {t('costing.batches.noConsumption')}
                </p>
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="font-medium">{t('costing.batches.orders')}</h3>
              {r.orders.length ? (
                <ul className="divide-y rounded-lg border">
                  {r.orders.map((o) => (
                    <li key={o.order.id} className="flex justify-between gap-3 px-3 py-2">
                      <span>
                        <Link to={`/orders/${o.order.id}`} className="font-medium hover:underline">
                          {o.order.orderNumber}
                        </Link>
                        <span className="text-muted-foreground ml-1.5 text-xs">
                          {o.customer.name} ·{' '}
                          {t(`costing.shareBasis.${o.shareBasis}`, {
                            percent: (Number(o.share) * 100).toFixed(1),
                          })}
                        </span>
                      </span>
                      <span className="tabular">{f.money(o.cost, TZS)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-xs">{t('costing.batches.noOrders')}</p>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Customer profitability ────────────────────────────────────────────────

export function ProfitabilityReport({ data }: { data: CustomerProfitabilityDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (!data.rows.length) return <NoData title={t('costing.profit.empty')} />;
  const tot = data.totals;
  return (
    <div className="grid gap-6">
      <section aria-label={t('costing.profit.summary')} className="grid gap-4 sm:grid-cols-3">
        <Kpi label={t('costing.profit.revenue')} value={f.money(tot.revenue, TZS)} />
        <Kpi
          label={t('costing.profit.cost')}
          value={f.money(num(tot.directCost) + num(tot.allocatedCost), TZS)}
          hint={t('costing.profit.costSplit', {
            direct: f.money(tot.directCost, TZS),
            allocated: f.money(tot.allocatedCost, TZS),
          })}
        />
        <Kpi
          label={t('costing.profit.profit')}
          value={f.money(tot.profit, TZS)}
          tone={num(tot.profit) < 0 ? 'danger' : undefined}
        />
      </section>
      {data.includesEstimates && (
        <p role="note" className="text-muted-foreground flex items-center gap-2 text-xs">
          <BasisBadge basis="ESTIMATED" /> {t('costing.profit.includesEstimates')}
        </p>
      )}
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('reports.customer')}</TableHead>
                <TableHead className="text-right">{t('costing.profit.revenue')}</TableHead>
                <TableHead className="text-right">{t('costing.profit.kg')}</TableHead>
                <TableHead className="text-right">{t('costing.profit.direct')}</TableHead>
                <TableHead className="text-right">{t('costing.profit.allocated')}</TableHead>
                <TableHead className="text-right">{t('costing.profit.profit')}</TableHead>
                <TableHead className="text-right">{t('costing.profit.margin')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.customer.id}>
                  <TableCell>
                    <CustomerCell customer={r.customer} />
                  </TableCell>
                  <TableCell className="tabular text-right">{f.money(r.revenue, TZS)}</TableCell>
                  <TableCell className="tabular text-right">
                    {t('reports.kg', { value: f.number(num(r.kgProcessed)) })}
                  </TableCell>
                  <TableCell className="tabular text-right">{f.money(r.directCost, TZS)}</TableCell>
                  <TableCell className="tabular text-muted-foreground text-right">
                    {f.money(r.allocatedCost, TZS)}
                  </TableCell>
                  <TableCell
                    className={cn(
                      'tabular text-right font-medium',
                      num(r.profit) < 0 && 'text-destructive',
                    )}
                  >
                    {f.money(r.profit, TZS)}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {r.marginPercent != null ? `${r.marginPercent}%` : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <tfoot className="bg-muted/40 border-t">
              <TableRow className="font-medium">
                <TableCell>{t('costing.total')}</TableCell>
                <TableCell className="tabular text-right">{f.money(tot.revenue, TZS)}</TableCell>
                <TableCell className="tabular text-right">
                  {t('reports.kg', { value: f.number(num(tot.kgProcessed)) })}
                </TableCell>
                <TableCell className="tabular text-right">{f.money(tot.directCost, TZS)}</TableCell>
                <TableCell className="tabular text-right">
                  {f.money(tot.allocatedCost, TZS)}
                </TableCell>
                <TableCell className="tabular text-right">{f.money(tot.profit, TZS)}</TableCell>
                <TableCell />
              </TableRow>
            </tfoot>
          </Table>
        </div>
      </Card>
      <p className="text-muted-foreground text-xs">{t('costing.profit.method')}</p>
    </div>
  );
}
