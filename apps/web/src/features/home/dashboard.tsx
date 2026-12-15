import { ORDER_LANES, type DashboardDto, type PermissionKey } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import {
  AlarmClockIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  BanknoteIcon,
  CalendarClockIcon,
  ClipboardListIcon,
  FileWarningIcon,
  HourglassIcon,
  PackageCheckIcon,
  ReceiptIcon,
  TruckIcon,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { OrderStatusBadge } from '@/features/ops/badges';
import { opsKeys, todayInZone } from '@/features/ops/queries';
import {
  AXIS_TICK,
  GRID_STROKE,
  SERIES,
  TOOLTIP_CURSOR,
  TOOLTIP_STYLE,
  useDayFormatters,
} from '@/features/reports/chart-theme';
import { ChartFrame, ChartLegend, SrDataTable } from '@/features/reports/charts';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

type Money = { currency: string; amount: string };

function Tile({
  icon: Icon,
  label,
  value,
  hint,
  to,
  tone = 'default',
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  to?: string;
  tone?: 'default' | 'warning' | 'danger';
}) {
  const body = (
    <Card className={cn('h-full transition-shadow', to && 'hover:shadow-md')}>
      <CardContent className="flex items-start gap-3">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            tone === 'danger'
              ? 'bg-destructive/12 text-destructive'
              : tone === 'warning'
                ? 'bg-warning/18 dark:text-warning text-[oklch(0.5_0.12_65)]'
                : 'bg-accent text-accent-foreground',
          )}
        >
          <Icon className="size-[18px]" />
        </div>
        <div className="min-w-0">
          <p className="text-muted-foreground text-[13px]">{label}</p>
          <div className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</div>
          {hint && <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
  return to ? (
    <Link
      to={to}
      className="focus-visible:ring-ring/40 rounded-xl focus-visible:outline-none focus-visible:ring-[3px]"
    >
      {body}
    </Link>
  ) : (
    body
  );
}

/** Amounts per currency, one line each; zero in the workspace currency when there are none. */
function MoneyLines({ amounts, fallbackCurrency }: { amounts: Money[]; fallbackCurrency: string }) {
  const f = useFormatters();
  if (!amounts.length) return <>{f.money(0, fallbackCurrency)}</>;
  return (
    <div className="space-y-0.5">
      {amounts.map((m, i) => (
        <div key={m.currency} className={cn(i > 0 && 'text-base')}>
          {f.money(m.amount, m.currency)}
        </div>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-3">
      <h2 className="text-muted-foreground text-xs font-medium uppercase tracking-wide">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </section>
  );
}

function ThroughputCard({ data }: { data: NonNullable<DashboardDto['throughput']> }) {
  const { t } = useTranslation();
  const d = useDayFormatters();
  const total = data.reduce((n, r) => n + r.received + r.delivered, 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('dashboard.throughput.title')}</CardTitle>
        <CardDescription>{t('dashboard.throughput.description')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {total === 0 ? (
          <p className="text-muted-foreground py-10 text-center text-sm">
            {t('dashboard.throughput.empty')}
          </p>
        ) : (
          <>
            <ChartLegend
              items={[
                { label: t('dashboard.throughput.received'), color: SERIES.secondary },
                { label: t('dashboard.throughput.delivered'), color: SERIES.primary },
              ]}
            />
            <ChartFrame height={220}>
              <ResponsiveContainer>
                <BarChart
                  accessibilityLayer={false}
                  data={data}
                  margin={{ top: 4, right: 4, bottom: 0, left: -16 }}
                >
                  <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={d.day}
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={12}
                  />
                  <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} />
                  <Tooltip
                    cursor={TOOLTIP_CURSOR}
                    contentStyle={TOOLTIP_STYLE}
                    labelFormatter={(v) => d.longDay(String(v))}
                  />
                  <Bar
                    dataKey="received"
                    name={t('dashboard.throughput.received')}
                    fill={SERIES.secondary}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={18}
                  />
                  <Bar
                    dataKey="delivered"
                    name={t('dashboard.throughput.delivered')}
                    fill={SERIES.primary}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={18}
                  />
                </BarChart>
              </ResponsiveContainer>
            </ChartFrame>
          </>
        )}
        <SrDataTable
          caption={t('dashboard.throughput.title')}
          rows={data}
          columns={[
            { label: t('dashboard.date'), value: (r) => d.longDay(r.date) },
            { label: t('dashboard.throughput.received'), value: (r) => r.received },
            { label: t('dashboard.throughput.delivered'), value: (r) => r.delivered },
          ]}
        />
      </CardContent>
    </Card>
  );
}

function RevenueByMonthCard({
  rows,
  fallbackCurrency,
}: {
  rows: NonNullable<DashboardDto['finance']>['revenueByMonth'];
  fallbackCurrency: string;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const currencies = React.useMemo(() => [...new Set(rows.map((r) => r.currency))], [rows]);
  const [currency, setCurrency] = React.useState(currencies[0] ?? fallbackCurrency);
  const active = currencies.includes(currency) ? currency : (currencies[0] ?? fallbackCurrency);
  const data = rows
    .filter((r) => r.currency === active)
    .map((r) => ({ month: r.month, amount: Number(r.amount) }));
  const hasRevenue = data.some((r) => r.amount > 0);
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>{t('dashboard.revenue.title')}</CardTitle>
          <CardDescription>{t('dashboard.revenue.description')}</CardDescription>
        </div>
        {currencies.length > 1 && (
          <Select value={active} onValueChange={setCurrency}>
            <SelectTrigger className="h-8 w-24" aria-label={t('dashboard.currency')}>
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
        )}
      </CardHeader>
      <CardContent>
        {!hasRevenue ? (
          <p className="text-muted-foreground py-10 text-center text-sm">
            {t('dashboard.revenue.empty')}
          </p>
        ) : (
          <ChartFrame height={220}>
            <ResponsiveContainer>
              <BarChart
                accessibilityLayer={false}
                data={data}
                margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                <XAxis
                  dataKey="month"
                  tickFormatter={d.month}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                />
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
                  labelFormatter={(v) => d.month(String(v))}
                  formatter={(v) => [f.money(Number(v), active), t('dashboard.revenue.invoiced')]}
                />
                <Bar dataKey="amount" fill={SERIES.primary} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        )}
        <SrDataTable
          caption={t('dashboard.revenue.title')}
          rows={data}
          columns={[
            { label: t('dashboard.month'), value: (r) => d.month(r.month) },
            { label: t('dashboard.revenue.invoiced'), value: (r) => f.money(r.amount, active) },
          ]}
        />
      </CardContent>
    </Card>
  );
}

function LanesCard({
  lanes,
  canOpen,
}: {
  lanes: NonNullable<DashboardDto['orders']>['byLane'];
  canOpen: boolean;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const max = Math.max(1, ...lanes.map((l) => l.count));
  const known = new Set<string>(ORDER_LANES.map((l) => l.key));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('dashboard.lanes.title')}</CardTitle>
        <CardDescription>{t('dashboard.lanes.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-1">
          {lanes
            .filter((l) => known.has(l.lane))
            .map((l) => {
              const label = t(`orderLane.${l.lane}`);
              const row = (
                <>
                  <span className="w-28 shrink-0 truncate text-sm">{label}</span>
                  <span className="bg-muted relative h-2.5 flex-1 overflow-hidden rounded-full">
                    <span
                      className="bg-primary absolute inset-y-0 left-0 rounded-full"
                      style={{ width: `${(l.count / max) * 100}%` }}
                    />
                  </span>
                  <span className="tabular w-10 text-right text-sm font-medium">
                    {f.number(l.count)}
                  </span>
                </>
              );
              return (
                <li key={l.lane}>
                  {canOpen ? (
                    <Link
                      to={`/orders?view=board&lane=${l.lane}`}
                      className="hover:bg-muted focus-visible:ring-ring/40 flex items-center gap-3 rounded-md px-2 py-1.5 focus-visible:outline-none focus-visible:ring-[3px]"
                    >
                      {row}
                      <span className="sr-only">
                        {t('dashboard.lanes.openSuffix', { count: l.count })}
                      </span>
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 px-2 py-1.5">{row}</div>
                  )}
                </li>
              );
            })}
        </ul>
      </CardContent>
    </Card>
  );
}

function RecentOrdersCard({ orders }: { orders: NonNullable<DashboardDto['orders']>['recent'] }) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>{t('dashboard.recent.title')}</CardTitle>
          <CardDescription>{t('dashboard.recent.description')}</CardDescription>
        </div>
        <Button asChild variant="ghost" size="sm">
          <Link to="/orders">
            {t('common.viewAll')} <ArrowRightIcon />
          </Link>
        </Button>
      </CardHeader>
      <CardContent>
        {orders.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">
            {t('dashboard.recent.empty')}
          </p>
        ) : (
          <ul className="divide-y">
            {orders.map((o) => (
              <li key={o.id}>
                <Link
                  to={`/orders/${o.id}`}
                  className="hover:bg-muted focus-visible:ring-ring/40 -mx-2 flex items-center gap-3 rounded-md px-2 py-2 focus-visible:outline-none focus-visible:ring-[3px]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      <span className="tabular">{o.orderNumber}</span>
                      <span className="text-muted-foreground font-normal">
                        {' '}
                        · {o.customer.name}
                      </span>
                    </p>
                    <p
                      className={cn(
                        'text-muted-foreground text-xs',
                        o.isOverdue && 'text-destructive',
                      )}
                    >
                      {o.dueAt
                        ? t('dashboard.recent.due', { date: f.dateTime(o.dueAt) })
                        : t('dashboard.recent.pieces', { count: o.pieces })}
                    </p>
                  </div>
                  <OrderStatusBadge status={o.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Operations dashboard. The API returns each section only when the user's permissions cover it,
 * so the dashboard shows exactly what the role is allowed to see.
 */
export function OperationsDashboard({ fallback }: { fallback?: React.ReactNode }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { tenant } = useSession();
  const f = useFormatters();
  const currency = tenant.settings.defaultCurrency;
  const q = useQuery({
    queryKey: opsKeys.dashboard,
    queryFn: () => api<DashboardDto>('/dashboard'),
    refetchInterval: 120_000,
  });
  const link = (perm: PermissionKey | PermissionKey[], to: string) =>
    (Array.isArray(perm) ? perm.some((p) => can(p)) : can(perm)) ? to : undefined;

  if (q.isError)
    return (
      <Card>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Card>
    );
  if (!q.data)
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy>
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-[84px] rounded-xl" />
        ))}
      </div>
    );

  const { orders, logistics, quality, finance, throughput } = q.data;
  if (!orders && !logistics && !quality && !finance && !throughput) return <>{fallback}</>;
  const ready = orders?.byLane.find((l) => l.lane === 'dispatch')?.count ?? 0;

  return (
    <div className="grid gap-6">
      {(orders || logistics || quality) && (
        <Section title={t('dashboard.operations')}>
          {orders && (
            <>
              <Tile
                icon={ClipboardListIcon}
                label={t('dashboard.kpi.openOrders')}
                value={f.number(orders.open)}
                hint={t('dashboard.kpi.createdToday', { count: orders.createdToday })}
                to={link('orders.view', '/orders')}
              />
              <Tile
                icon={CalendarClockIcon}
                label={t('dashboard.kpi.dueToday')}
                value={f.number(orders.dueToday)}
                to={link('orders.view', `/orders?dueOn=${todayInZone(tenant.settings.timezone)}`)}
              />
              <Tile
                icon={AlarmClockIcon}
                label={t('dashboard.kpi.overdue')}
                value={f.number(orders.overdue)}
                tone={orders.overdue ? 'danger' : 'default'}
                to={link('orders.view', '/orders?overdue=true')}
              />
              <Tile
                icon={PackageCheckIcon}
                label={t('dashboard.kpi.dispatch')}
                value={f.number(ready)}
                hint={
                  orders.onHold ? t('dashboard.kpi.onHold', { count: orders.onHold }) : undefined
                }
                to={link('orders.view', '/orders?view=board&lane=dispatch')}
              />
            </>
          )}
          {logistics && (
            <>
              <Tile
                icon={TruckIcon}
                label={t('dashboard.kpi.collectionsToday')}
                value={f.number(logistics.collectionsToday)}
                to={link(['logistics.view', 'logistics.view_assigned'], '/logistics')}
              />
              <Tile
                icon={TruckIcon}
                label={t('dashboard.kpi.deliveriesToday')}
                value={f.number(logistics.deliveriesToday)}
                to={link(['logistics.view', 'logistics.view_assigned'], '/logistics')}
              />
              <Tile
                icon={HourglassIcon}
                label={t('dashboard.kpi.runsInProgress')}
                value={f.number(logistics.runsInProgress)}
                to={link(['logistics.view', 'logistics.view_assigned'], '/logistics')}
              />
            </>
          )}
          {quality && (
            <Tile
              icon={AlertTriangleIcon}
              label={t('dashboard.kpi.openDiscrepancies')}
              value={f.number(quality.openDiscrepancies)}
              tone={quality.openDiscrepancies ? 'warning' : 'default'}
              to={link('linen_tracking.view', '/discrepancies')}
            />
          )}
        </Section>
      )}

      {finance && (
        <Section title={t('dashboard.finance')}>
          <Tile
            icon={ReceiptIcon}
            label={t('dashboard.kpi.invoicedThisMonth')}
            value={<MoneyLines amounts={finance.invoicedThisMonth} fallbackCurrency={currency} />}
            to={link('invoices.view', '/invoices')}
          />
          <Tile
            icon={BanknoteIcon}
            label={t('dashboard.kpi.collectedThisMonth')}
            value={<MoneyLines amounts={finance.collectedThisMonth} fallbackCurrency={currency} />}
            to={link('payments.view', '/payments')}
          />
          <Tile
            icon={FileWarningIcon}
            label={t('dashboard.kpi.outstanding')}
            value={<MoneyLines amounts={finance.outstanding} fallbackCurrency={currency} />}
            to={link('invoices.view', '/invoices?status=ISSUED')}
          />
          <Tile
            icon={AlarmClockIcon}
            label={t('dashboard.kpi.overdueInvoices')}
            value={<MoneyLines amounts={finance.overdue} fallbackCurrency={currency} />}
            tone={finance.overdue.some((m) => Number(m.amount) > 0) ? 'danger' : 'default'}
            to={link('invoices.view', '/invoices?overdue=true')}
          />
        </Section>
      )}

      {(throughput || finance) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {throughput && <ThroughputCard data={throughput} />}
          {finance && (
            <RevenueByMonthCard rows={finance.revenueByMonth} fallbackCurrency={currency} />
          )}
        </div>
      )}

      {orders && (
        <div className="grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <LanesCard lanes={orders.byLane} canOpen={can('orders.view')} />
          </div>
          <div className="lg:col-span-3">
            <RecentOrdersCard orders={orders.recent} />
          </div>
        </div>
      )}
    </div>
  );
}
