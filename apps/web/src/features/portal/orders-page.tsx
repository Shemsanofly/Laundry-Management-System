import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ClipboardListIcon, SearchIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { FilterTabs, FilterTabsList, FilterTabsTrigger } from '@/components/ui/tabs';
import { OrderStatusBadge } from '@/features/ops/badges';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { ConfirmationBadge } from './badges';
import { portalKeys } from './queries';
import type { PortalOrderSummaryDto } from './types';

const VIEWS = ['active', 'history', 'all'] as const;
type View = (typeof VIEWS)[number];

export function PortalOrdersPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requested = params.get('view') as View | null;
  const view: View = requested && VIEWS.includes(requested) ? requested : 'active';
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim(), 300);
  const [page, setPage] = React.useState(1);

  React.useEffect(() => setPage(1), [view, debounced]);

  const query = useQuery({
    queryKey: [...portalKeys.orders, { view, search: debounced, page }],
    queryFn: ({ signal }) =>
      api<Paginated<PortalOrderSummaryDto>>('/portal/orders', {
        signal,
        query: { view, search: debounced || undefined, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<PortalOrderSummaryDto, unknown>[]>(
    () => [
      {
        id: 'order',
        header: t('portal.orders.fields.order'),
        cell: ({ row: { original: o } }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="tabular font-medium">{o.orderNumber}</span>
              {o.isExpress && <Badge variant="warning">{t('portal.common.express')}</Badge>}
            </div>
            <div className="text-muted-foreground truncate text-xs">
              {[o.location?.name, o.customerReference].filter(Boolean).join(' · ')}
            </div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('portal.orders.fields.status'),
        cell: ({ row: { original: o } }) => (
          <div className="flex flex-wrap items-center gap-1">
            <OrderStatusBadge status={o.status} />
            <ConfirmationBadge value={o.customerConfirmation} />
            {o.openIssues > 0 && (
              <Badge variant="destructive">
                {t('portal.orders.openIssues', { count: o.openIssues })}
              </Badge>
            )}
          </div>
        ),
      },
      {
        id: 'pieces',
        header: t('portal.orders.fields.pieces'),
        cell: ({ row }) => <span className="tabular">{f.number(row.original.pieces)}</span>,
      },
      {
        id: 'dates',
        header: t('portal.orders.fields.dates'),
        cell: ({ row: { original: o } }) => (
          <span className="text-muted-foreground tabular text-xs">
            {o.deliveredAt
              ? t('portal.orders.deliveredOn', { date: f.dateTime(o.deliveredAt) })
              : o.dueAt
                ? t('portal.orders.dueOn', { date: f.dateTime(o.dueAt) })
                : o.collectionDate
                  ? t('portal.orders.collectionOn', { date: f.dateTime(o.collectionDate) })
                  : f.dateTime(o.createdAt)}
          </span>
        ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <PageHeader title={t('portal.orders.title')} description={t('portal.orders.description')} />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <FilterTabs value={view} onValueChange={(v) => setParams({ view: v }, { replace: true })}>
          <FilterTabsList>
            {VIEWS.map((v) => (
              <FilterTabsTrigger key={v} value={v}>
                {t(`portal.orders.views.${v}`)}
              </FilterTabsTrigger>
            ))}
          </FilterTabsList>
        </FilterTabs>
        <div className="relative sm:ml-auto sm:w-64">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('portal.orders.search')}
            aria-label={t('portal.orders.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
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
          data={query.data?.data}
          getRowId={(o) => o.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(o) => void navigate(`/portal/orders/${o.id}`)}
          empty={
            <EmptyState
              icon={debounced ? SearchIcon : ClipboardListIcon}
              title={
                debounced
                  ? t('portal.orders.noMatches')
                  : view === 'active'
                    ? t('portal.orders.emptyActive')
                    : t('portal.orders.empty')
              }
            />
          }
        />
      )}
    </>
  );
}
