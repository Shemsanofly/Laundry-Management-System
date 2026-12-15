import type {
  AgingReportDto,
  LossReportDto,
  ProductionReportDto,
  SalesReportDto,
} from '@linenflow/shared';
import { BarChart3Icon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';
import {
  AXIS_TICK,
  GRID_STROKE,
  SERIES,
  TOOLTIP_CURSOR,
  TOOLTIP_STYLE,
  useDayFormatters,
} from './chart-theme';
import { ChartFrame, ChartLegend, SrDataTable } from './charts';

type CustomerRef = { id: string; code: string; name: string };

export function CustomerCell({ customer }: { customer: CustomerRef }) {
  const { can } = useAuth();
  const body = (
    <>
      <span className="font-medium">{customer.name}</span>
      <span className="text-muted-foreground ml-1.5 text-xs">{customer.code}</span>
    </>
  );
  return can('customers.view') ? (
    <Link to={`/customers/${customer.id}`} className="hover:underline">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Kpi({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: 'danger';
}) {
  return (
    <Card>
      <CardContent>
        <p className="text-muted-foreground text-[13px]">{label}</p>
        <p
          className={cn(
            'tabular mt-0.5 text-xl font-semibold tracking-tight',
            tone === 'danger' && 'text-destructive',
          )}
        >
          {value}
        </p>
        {hint && <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function NoData({ title }: { title?: string }) {
  const { t } = useTranslation();
  return (
    <Card>
      <EmptyState
        icon={BarChart3Icon}
        title={title ?? t('reports.empty')}
        description={t('reports.emptyDescription')}
      />
    </Card>
  );
}

function CurrencyPicker({
  currencies,
  value,
  onChange,
}: {
  currencies: string[];
  value: string;
  onChange: (c: string) => void;
}) {
  const { t } = useTranslation();
  if (currencies.length < 2) return null;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-24" aria-label={t('reports.currency')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {currencies.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useCurrency(currencies: string[]) {
  const [picked, setPicked] = React.useState<string | null>(null);
  const active = picked && currencies.includes(picked) ? picked : (currencies[0] ?? '');
  return [active, setPicked] as const;
}

const num = (s: string) => Number(s);

// ── Sales ──────────────────────────────────────────────────────────────────

export function SalesReport({ data }: { data: SalesReportDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const currencies = data.totals.map((x) => x.currency);
  const [currency, setCurrency] = useCurrency(currencies);
  if (!data.rows.length) return <NoData title={t('reports.sales.empty')} />;

  const chartRows = data.rows
    .filter((r) => r.currency === currency)
    .sort((a, b) => num(b.invoiced) - num(a.invoiced))
    .slice(0, 10)
    .map((r) => ({ name: r.customer.name, invoiced: num(r.invoiced), paid: num(r.paid) }));

  return (
    <div className="grid gap-6">
      {data.totals.map((tot) => (
        <section
          key={tot.currency}
          aria-label={t('reports.sales.totalsIn', { currency: tot.currency })}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <Kpi label={t('reports.sales.invoiced')} value={f.money(tot.invoiced, tot.currency)} />
          <Kpi label={t('reports.sales.credited')} value={f.money(tot.credited, tot.currency)} />
          <Kpi label={t('reports.sales.paid')} value={f.money(tot.paid, tot.currency)} />
          <Kpi
            label={t('reports.sales.outstanding')}
            value={f.money(tot.outstanding, tot.currency)}
            tone={num(tot.outstanding) > 0 ? 'danger' : undefined}
          />
        </section>
      ))}

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-2">
          <div>
            <CardTitle>{t('reports.sales.chartTitle')}</CardTitle>
            <CardDescription>
              {t('reports.periodLabel', { from: d.longDay(data.from), to: d.longDay(data.to) })}
            </CardDescription>
          </div>
          <CurrencyPicker currencies={currencies} value={currency} onChange={setCurrency} />
        </CardHeader>
        <CardContent className="grid gap-3">
          <ChartLegend
            items={[
              { label: t('reports.sales.invoiced'), color: SERIES.secondary },
              { label: t('reports.sales.paid'), color: SERIES.primary },
            ]}
          />
          <ChartFrame height={Math.max(160, chartRows.length * 44)}>
            <ResponsiveContainer>
              <BarChart
                accessibilityLayer={false}
                data={chartRows}
                layout="vertical"
                margin={{ top: 0, right: 8, bottom: 0, left: 0 }}
              >
                <CartesianGrid horizontal={false} stroke={GRID_STROKE} />
                <XAxis
                  type="number"
                  tickFormatter={d.compact}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={140}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  cursor={TOOLTIP_CURSOR}
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v, name) => [f.money(Number(v), currency), name]}
                />
                <Bar
                  dataKey="invoiced"
                  name={t('reports.sales.invoiced')}
                  fill={SERIES.secondary}
                  radius={[0, 3, 3, 0]}
                  maxBarSize={14}
                />
                <Bar
                  dataKey="paid"
                  name={t('reports.sales.paid')}
                  fill={SERIES.primary}
                  radius={[0, 3, 3, 0]}
                  maxBarSize={14}
                />
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        </CardContent>
      </Card>

      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('reports.customer')}</TableHead>
              <TableHead className="text-right">{t('reports.sales.invoices')}</TableHead>
              <TableHead className="text-right">{t('reports.sales.invoiced')}</TableHead>
              <TableHead className="text-right">{t('reports.sales.credited')}</TableHead>
              <TableHead className="text-right">{t('reports.sales.paid')}</TableHead>
              <TableHead className="text-right">{t('reports.sales.outstanding')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((r) => (
              <TableRow key={`${r.customer.id}-${r.currency}`}>
                <TableCell>
                  <CustomerCell customer={r.customer} />
                </TableCell>
                <TableCell className="tabular text-right">{f.number(r.invoiceCount)}</TableCell>
                <TableCell className="tabular text-right">
                  {f.money(r.invoiced, r.currency)}
                </TableCell>
                <TableCell className="tabular text-right">
                  {f.money(r.credited, r.currency)}
                </TableCell>
                <TableCell className="tabular text-right">{f.money(r.paid, r.currency)}</TableCell>
                <TableCell
                  className={cn(
                    'tabular text-right',
                    num(r.outstanding) > 0 && 'text-destructive font-medium',
                  )}
                >
                  {f.money(r.outstanding, r.currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <tfoot className="bg-muted/40 border-t">
            {data.totals.map((tot) => (
              <TableRow key={tot.currency} className="font-medium">
                <TableCell>{t('reports.totalIn', { currency: tot.currency })}</TableCell>
                <TableCell />
                <TableCell className="tabular text-right">
                  {f.money(tot.invoiced, tot.currency)}
                </TableCell>
                <TableCell className="tabular text-right">
                  {f.money(tot.credited, tot.currency)}
                </TableCell>
                <TableCell className="tabular text-right">
                  {f.money(tot.paid, tot.currency)}
                </TableCell>
                <TableCell className="tabular text-right">
                  {f.money(tot.outstanding, tot.currency)}
                </TableCell>
              </TableRow>
            ))}
          </tfoot>
        </Table>
      </Card>
    </div>
  );
}

// ── Aging ──────────────────────────────────────────────────────────────────

const AGING_BUCKETS = [
  { key: 'current', color: SERIES.good },
  { key: 'days1to30', color: SERIES.secondary },
  { key: 'days31to60', color: SERIES.caution },
  { key: 'days61to90', color: SERIES.bad },
  { key: 'over90', color: SERIES.bad },
] as const;

type AgingRow = AgingReportDto['rows'][number];

export function AgingReport({ data }: { data: AgingReportDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const currencies = [...new Set(data.rows.map((r) => r.currency))].sort();
  const [currency, setCurrency] = useCurrency(currencies);
  if (!data.rows.length) return <NoData title={t('reports.aging.empty')} />;

  const rows = data.rows.filter((r) => r.currency === currency);
  const sum = (k: keyof Omit<AgingRow, 'customer' | 'currency'>) =>
    rows.reduce((n, r) => n + num(r[k]), 0);
  const buckets = AGING_BUCKETS.map((b) => ({
    key: b.key,
    label: t(`reports.aging.${b.key}`),
    amount: sum(b.key),
    color: b.color,
  }));
  const total = sum('total');
  const overdue = total - sum('current');

  return (
    <div className="grid gap-6">
      <section aria-label={t('reports.aging.summary')} className="grid gap-4 sm:grid-cols-3">
        <Kpi label={t('reports.aging.totalOpen')} value={f.money(total, currency)} />
        <Kpi
          label={t('reports.aging.overdue')}
          value={f.money(overdue, currency)}
          tone={overdue > 0 ? 'danger' : undefined}
        />
        <Kpi
          label={t('reports.aging.customers')}
          value={f.number(rows.length)}
          hint={t('reports.asOfDate', { date: d.longDay(data.asOf) })}
        />
      </section>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-2">
          <div>
            <CardTitle>{t('reports.aging.chartTitle')}</CardTitle>
            <CardDescription>
              {t('reports.asOfDate', { date: d.longDay(data.asOf) })}
            </CardDescription>
          </div>
          <CurrencyPicker currencies={currencies} value={currency} onChange={setCurrency} />
        </CardHeader>
        <CardContent>
          <ChartFrame height={220}>
            <ResponsiveContainer>
              <BarChart
                accessibilityLayer={false}
                data={buckets}
                margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} />
                <YAxis
                  tickFormatter={d.compact}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <Tooltip
                  cursor={TOOLTIP_CURSOR}
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v) => [f.money(Number(v), currency), t('reports.aging.amount')]}
                />
                <Bar dataKey="amount" radius={[4, 4, 0, 0]} maxBarSize={48}>
                  {buckets.map((b) => (
                    <Cell key={b.key} fill={b.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
          <SrDataTable
            caption={t('reports.aging.chartTitle')}
            rows={buckets}
            columns={[
              { label: t('reports.aging.bucket'), value: (b) => b.label },
              { label: t('reports.aging.amount'), value: (b) => f.money(b.amount, currency) },
            ]}
          />
        </CardContent>
      </Card>

      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('reports.customer')}</TableHead>
              {AGING_BUCKETS.map((b) => (
                <TableHead key={b.key} className="text-right">
                  {t(`reports.aging.${b.key}`)}
                </TableHead>
              ))}
              <TableHead className="text-right">{t('reports.aging.total')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((r) => (
              <TableRow key={`${r.customer.id}-${r.currency}`}>
                <TableCell>
                  <CustomerCell customer={r.customer} />
                </TableCell>
                {AGING_BUCKETS.map((b) => (
                  <TableCell
                    key={b.key}
                    className={cn(
                      'tabular text-right',
                      num(r[b.key]) === 0 && 'text-muted-foreground',
                      (b.key === 'days61to90' || b.key === 'over90') &&
                        num(r[b.key]) > 0 &&
                        'text-destructive font-medium',
                    )}
                  >
                    {f.money(r[b.key], r.currency)}
                  </TableCell>
                ))}
                <TableCell className="tabular text-right font-medium">
                  {f.money(r.total, r.currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

// ── Production ─────────────────────────────────────────────────────────────

export function ProductionReport({ data }: { data: ProductionReportDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const hasDays = data.byDay.some((r) => r.received || r.delivered);
  if (!data.ordersCreated && !data.ordersDelivered && !hasDays && !data.byService.length)
    return <NoData title={t('reports.production.empty')} />;

  const turnaround = data.averageTurnaroundHours;
  return (
    <div className="grid gap-6">
      <section
        aria-label={t('reports.production.summary')}
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Kpi
          label={t('reports.production.ordersCreated')}
          value={f.number(data.ordersCreated)}
          hint={t('reports.production.delivered', { count: data.ordersDelivered })}
        />
        <Kpi
          label={t('reports.production.pieces')}
          value={f.number(data.piecesReceived)}
          hint={t('reports.production.piecesDelivered', { count: data.piecesDelivered })}
        />
        <Kpi
          label={t('reports.production.turnaround')}
          value={
            turnaround === null
              ? '—'
              : t('reports.production.hours', {
                  value: f.number(Math.round(turnaround * 10) / 10),
                })
          }
        />
        <Kpi
          label={t('reports.production.onTime')}
          value={data.onTimeRatePct === null ? '—' : `${f.number(data.onTimeRatePct)}%`}
          tone={data.onTimeRatePct !== null && data.onTimeRatePct < 90 ? 'danger' : undefined}
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>{t('reports.production.chartTitle')}</CardTitle>
          <CardDescription>
            {t('reports.periodLabel', { from: d.longDay(data.from), to: d.longDay(data.to) })}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {hasDays ? (
            <>
              <ChartLegend
                items={[
                  { label: t('reports.production.received'), color: SERIES.secondary },
                  { label: t('reports.production.deliveredSeries'), color: SERIES.primary },
                ]}
              />
              <ChartFrame height={240}>
                <ResponsiveContainer>
                  <BarChart
                    accessibilityLayer={false}
                    data={data.byDay}
                    margin={{ top: 4, right: 4, bottom: 0, left: -16 }}
                  >
                    <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={d.day}
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      contentStyle={TOOLTIP_STYLE}
                      labelFormatter={(v) => d.longDay(String(v))}
                    />
                    <Bar
                      dataKey="received"
                      name={t('reports.production.received')}
                      fill={SERIES.secondary}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={16}
                    />
                    <Bar
                      dataKey="delivered"
                      name={t('reports.production.deliveredSeries')}
                      fill={SERIES.primary}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={16}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartFrame>
            </>
          ) : (
            <p className="text-muted-foreground py-8 text-center text-sm">
              {t('reports.production.noDays')}
            </p>
          )}
          <SrDataTable
            caption={t('reports.production.chartTitle')}
            rows={data.byDay}
            columns={[
              { label: t('reports.date'), value: (r) => d.longDay(r.date) },
              { label: t('reports.production.received'), value: (r) => r.received },
              { label: t('reports.production.deliveredSeries'), value: (r) => r.delivered },
            ]}
          />
        </CardContent>
      </Card>

      <Card className="overflow-hidden p-0">
        <CardHeader className="pt-5">
          <CardTitle>{t('reports.production.byService')}</CardTitle>
        </CardHeader>
        {data.byService.length ? (
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('reports.production.service')}</TableHead>
                <TableHead className="text-right">{t('reports.production.orders')}</TableHead>
                <TableHead className="text-right">{t('reports.production.pieces')}</TableHead>
                <TableHead className="text-right">{t('reports.production.weight')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.byService.map((r) => (
                <TableRow key={r.service.id}>
                  <TableCell>
                    <span className="font-medium">{r.service.name}</span>
                    <span className="text-muted-foreground ml-1.5 text-xs">{r.service.code}</span>
                  </TableCell>
                  <TableCell className="tabular text-right">{f.number(r.orders)}</TableCell>
                  <TableCell className="tabular text-right">{f.number(r.pieces)}</TableCell>
                  <TableCell className="tabular text-right">
                    {t('reports.kg', { value: f.number(Number(r.weightKg)) })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-muted-foreground px-6 pb-6 text-sm">
            {t('reports.production.noServices')}
          </p>
        )}
      </Card>
    </div>
  );
}

// ── Linen loss ─────────────────────────────────────────────────────────────

export function LossReport({ data }: { data: LossReportDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (!data.rows.length) return <NoData title={t('reports.loss.empty')} />;

  const total = (k: 'piecesReceived' | 'shortage' | 'damaged' | 'stained' | 'lost') =>
    data.rows.reduce((n, r) => n + r[k], 0);
  const over = data.rows.filter((r) => r.overThreshold).length;
  const chartRows = data.rows
    .filter((r) => r.lossRatePct !== null)
    .slice(0, 12)
    .map((r) => ({ name: r.customer.name, rate: r.lossRatePct ?? 0, over: r.overThreshold }));
  const pct = (v: number) => `${f.number(Math.round(v * 100) / 100)}%`;

  return (
    <div className="grid gap-6">
      <section
        aria-label={t('reports.loss.summary')}
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Kpi label={t('reports.loss.piecesReceived')} value={f.number(total('piecesReceived'))} />
        <Kpi label={t('discrepancyType.SHORTAGE')} value={f.number(total('shortage'))} />
        <Kpi
          label={t('reports.loss.damagedStainedLost')}
          value={f.number(total('damaged') + total('stained') + total('lost'))}
        />
        <Kpi
          label={t('reports.loss.overThreshold')}
          value={f.number(over)}
          tone={over > 0 ? 'danger' : undefined}
        />
      </section>

      {chartRows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('reports.loss.chartTitle')}</CardTitle>
            <CardDescription>{t('reports.loss.chartDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <ChartLegend
              items={[
                { label: t('reports.loss.withinLimit'), color: SERIES.primary },
                { label: t('reports.loss.aboveLimit'), color: SERIES.bad },
              ]}
            />
            <ChartFrame height={Math.max(140, chartRows.length * 36)}>
              <ResponsiveContainer>
                <BarChart
                  accessibilityLayer={false}
                  data={chartRows}
                  layout="vertical"
                  margin={{ top: 0, right: 8, bottom: 0, left: 0 }}
                >
                  <CartesianGrid horizontal={false} stroke={GRID_STROKE} />
                  <XAxis
                    type="number"
                    tickFormatter={(v: number) => `${v}%`}
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={140}
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={TOOLTIP_CURSOR}
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(v) => [pct(Number(v)), t('reports.loss.lossRate')]}
                  />
                  <Bar dataKey="rate" radius={[0, 3, 3, 0]} maxBarSize={16}>
                    {chartRows.map((r) => (
                      <Cell key={r.name} fill={r.over ? SERIES.bad : SERIES.primary} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartFrame>
          </CardContent>
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('reports.customer')}</TableHead>
              <TableHead className="text-right">{t('reports.loss.piecesReceived')}</TableHead>
              <TableHead className="text-right">{t('discrepancyType.SHORTAGE')}</TableHead>
              <TableHead className="text-right">{t('discrepancyType.DAMAGED')}</TableHead>
              <TableHead className="text-right">{t('discrepancyType.STAINED')}</TableHead>
              <TableHead className="text-right">{t('discrepancyType.LOST')}</TableHead>
              <TableHead className="text-right">{t('reports.loss.lossRate')}</TableHead>
              <TableHead className="text-right">{t('reports.loss.contractMax')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((r) => (
              <TableRow key={r.customer.id}>
                <TableCell>
                  <CustomerCell customer={r.customer} />
                </TableCell>
                <TableCell className="tabular text-right">{f.number(r.piecesReceived)}</TableCell>
                <TableCell className="tabular text-right">{f.number(r.shortage)}</TableCell>
                <TableCell className="tabular text-right">{f.number(r.damaged)}</TableCell>
                <TableCell className="tabular text-right">{f.number(r.stained)}</TableCell>
                <TableCell className="tabular text-right">{f.number(r.lost)}</TableCell>
                <TableCell className="tabular text-right">
                  {r.lossRatePct === null ? (
                    '—'
                  ) : r.overThreshold ? (
                    <Badge variant="destructive">{pct(r.lossRatePct)}</Badge>
                  ) : (
                    pct(r.lossRatePct)
                  )}
                </TableCell>
                <TableCell className="tabular text-muted-foreground text-right">
                  {r.contractMaxLossRatePct === null ? '—' : pct(Number(r.contractMaxLossRatePct))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
