import {
  SUBSCRIPTION_ACCESS_LEVELS,
  TENANT_STATUSES,
  type Paginated,
  type PlatformAnalytics,
  type PlatformTenantUsageRow,
} from '@linenflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ActivityIcon, Building2Icon, SearchIcon, ShoppingBagIcon, UsersIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Input } from '@/components/ui/input';
import {
  AXIS_TICK,
  GRID_STROKE,
  SERIES,
  TOOLTIP_CURSOR,
  TOOLTIP_STYLE,
  useDayFormatters,
} from '@/features/reports/chart-theme';
import { ChartFrame, SrDataTable } from '@/features/reports/charts';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import {
  AccessBadge,
  PageSkeleton,
  Section,
  Stat,
  TenantStatusBadge,
  formatBytes,
} from './platform-ui';

function MonthlyBars({
  title,
  rows,
  color,
}: {
  title: string;
  rows: { month: string; count: number }[];
  color: string;
}) {
  const { t } = useTranslation();
  const d = useDayFormatters();
  return (
    <Section title={title}>
      <ChartFrame height={200}>
        <ResponsiveContainer>
          <BarChart
            accessibilityLayer={false}
            data={rows}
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
              allowDecimals={false}
              tickFormatter={d.compact}
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <Tooltip
              cursor={TOOLTIP_CURSOR}
              contentStyle={TOOLTIP_STYLE}
              labelFormatter={(m) => d.month(String(m))}
              formatter={(v) => [v, title]}
            />
            <Bar dataKey="count" fill={color} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>
      <SrDataTable
        caption={title}
        columns={[
          { label: t('platform.overview.month'), value: (r) => d.month(r.month) },
          { label: t('platform.overview.count'), value: (r) => r.count },
        ]}
        rows={rows}
      />
    </Section>
  );
}

function Breakdown({ items }: { items: { label: React.ReactNode; count: number }[] }) {
  const f = useFormatters();
  return (
    <ul className="grid gap-1.5 text-sm">
      {items.map((i, idx) => (
        <li key={idx} className="flex items-center justify-between gap-2">
          <span>{i.label}</span>
          <span className="tabular font-medium">{f.number(i.count)}</span>
        </li>
      ))}
    </ul>
  );
}

function UsageTable() {
  const { t, i18n } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim(), 300);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced]);
  const query = useQuery({
    queryKey: ['platform', 'analytics', 'tenants', { debounced, page }],
    queryFn: ({ signal }) =>
      platformApi<Paginated<PlatformTenantUsageRow>>('/analytics/tenants', {
        signal,
        query: { search: debounced || undefined, page, pageSize: 10 },
      }),
    placeholderData: keepPreviousData,
  });
  const columns = React.useMemo<ColumnDef<PlatformTenantUsageRow, unknown>[]>(
    () => [
      {
        id: 'tenant',
        header: t('platform.tenants.workspace'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium">{r.tenant.name}</span>
              <TenantStatusBadge status={r.tenant.status} />
            </div>
            <div className="text-muted-foreground truncate text-xs">
              {[r.tenant.slug, r.plan?.name].filter(Boolean).join(' · ')}
            </div>
          </div>
        ),
      },
      {
        id: 'users',
        header: t('platform.usage.users'),
        cell: ({ row }) => <span className="tabular">{f.number(row.original.users)}</span>,
      },
      {
        id: 'customers',
        header: t('platform.usage.customers'),
        cell: ({ row }) => <span className="tabular">{f.number(row.original.customers)}</span>,
      },
      {
        id: 'orders',
        header: t('platform.usage.orders30'),
        cell: ({ row }) => (
          <span className="tabular">{f.number(row.original.ordersLast30Days)}</span>
        ),
      },
      {
        id: 'storage',
        header: t('platform.usage.storage'),
        cell: ({ row }) => (
          <span className="tabular">{formatBytes(row.original.storageBytes, i18n.language)}</span>
        ),
      },
      {
        id: 'activity',
        header: t('platform.tenants.lastActivity'),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {row.original.lastActivityAt
              ? f.relative(row.original.lastActivityAt)
              : t('platform.never')}
          </span>
        ),
      },
    ],
    [t, f, i18n.language],
  );
  return (
    <Section
      title={t('platform.overview.usageTitle')}
      description={t('platform.overview.usageDescription')}
      actions={
        <div className="relative sm:w-56">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('platform.tenants.search')}
            aria-label={t('platform.tenants.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      }
    >
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.data}
          getRowId={(r) => r.tenant.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(r) => void navigate(`/platform/tenants/${r.tenant.id}`)}
          empty={<EmptyState title={t('platform.tenants.empty')} />}
        />
      )}
    </Section>
  );
}

export function OverviewPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const query = useQuery({
    queryKey: ['platform', 'analytics'],
    queryFn: ({ signal }) => platformApi<PlatformAnalytics>('/analytics', { signal }),
  });

  return (
    <>
      <PageHeader
        title={t('platform.overview.title')}
        description={t('platform.overview.description')}
      />
      {query.isPending ? (
        <PageSkeleton />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={t('platform.overview.workspaces')}
              value={f.number(query.data.tenants.total)}
              icon={Building2Icon}
            />
            <Stat
              label={t('platform.overview.paying')}
              value={f.number(
                query.data.tenants.byAccess.active + query.data.tenants.byAccess.grace,
              )}
              hint={t('platform.overview.payingHint', {
                grace: f.number(query.data.tenants.byAccess.grace),
              })}
              icon={ActivityIcon}
            />
            <Stat
              label={t('platform.overview.activeUsers')}
              value={f.number(query.data.activeUsersLast30Days)}
              hint={t('platform.overview.last30Days')}
              icon={UsersIcon}
            />
            <Stat
              label={t('platform.overview.ordersThisMonth')}
              value={f.number(query.data.ordersByMonth.at(-1)?.count ?? 0)}
              icon={ShoppingBagIcon}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Section title={t('platform.overview.byStatus')}>
              <Breakdown
                items={TENANT_STATUSES.map((s) => ({
                  label: <TenantStatusBadge status={s} />,
                  count: query.data.tenants.byStatus[s] ?? 0,
                }))}
              />
            </Section>
            <Section title={t('platform.overview.byAccess')}>
              <Breakdown
                items={SUBSCRIPTION_ACCESS_LEVELS.map((a) => ({
                  label: <AccessBadge access={a} />,
                  count: query.data.tenants.byAccess[a] ?? 0,
                }))}
              />
            </Section>
            <Section title={t('platform.overview.byPlan')}>
              {query.data.tenants.byPlan.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('platform.tenants.empty')}</p>
              ) : (
                <Breakdown
                  items={query.data.tenants.byPlan.map((p) => ({
                    label: p.plan?.name ?? t('platform.noPlan'),
                    count: p.count,
                  }))}
                />
              )}
            </Section>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <MonthlyBars
              title={t('platform.overview.newWorkspaces')}
              rows={query.data.newTenantsByMonth}
              color={SERIES.primary}
            />
            <MonthlyBars
              title={t('platform.overview.orders')}
              rows={query.data.ordersByMonth}
              color={SERIES.secondary}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {t('platform.overview.generatedAt', { time: f.dateTime(query.data.generatedAt) })}
          </p>
          <UsageTable />
        </div>
      )}
    </>
  );
}
