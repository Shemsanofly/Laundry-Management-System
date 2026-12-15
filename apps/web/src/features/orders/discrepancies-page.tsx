import { DISCREPANCY_STATUSES, DISCREPANCY_TYPES, type DiscrepancyDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangleIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/features/auth/auth-context';
import { DiscrepancyStatusBadge } from '@/features/ops/badges';
import { opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { CustomerCombobox, type CustomerChoice } from './customer-combobox';
import { ResolveDiscrepancyDialog } from './resolve-discrepancy-dialog';

const ALL = '__all';

export function DiscrepanciesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const [status, setStatus] = React.useState<string>('OPEN');
  const [type, setType] = React.useState<string>(ALL);
  const [customer, setCustomer] = React.useState<CustomerChoice | null>(null);
  const [page, setPage] = React.useState(1);
  const [resolving, setResolving] = React.useState<DiscrepancyDto | null>(null);
  const canResolve = can('linen_tracking.approve');

  React.useEffect(() => setPage(1), [status, type, customer]);

  const query = useQuery({
    queryKey: [...opsKeys.discrepancies, { status, type, customerId: customer?.id, page }],
    queryFn: ({ signal }) =>
      api<Paginated<DiscrepancyDto>>('/discrepancies', {
        signal,
        query: {
          status: status === ALL ? undefined : status,
          type: type === ALL ? undefined : type,
          customerId: customer?.id,
          page,
          pageSize: 25,
        },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<DiscrepancyDto, unknown>[]>(
    () => [
      {
        id: 'issue',
        header: t('discrepancies.fields.issue'),
        cell: ({ row: { original: d } }) => (
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 font-medium">
              {t('discrepancies.summary', {
                count: d.quantity,
                type: t(`discrepancyType.${d.type}`),
              })}
              {d.isAutomatic && <Badge variant="outline">{t('discrepancies.automatic')}</Badge>}
            </div>
            <div className="text-muted-foreground truncate text-xs">
              {[d.item?.label, d.checkpoint && t(`countCheckpoint.${d.checkpoint}`)]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        ),
      },
      {
        id: 'order',
        header: t('discrepancies.fields.order'),
        cell: ({ row: { original: d } }) => (
          <Link
            to={`/orders/${d.order.id}`}
            className="tabular text-primary hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {d.order.orderNumber}
          </Link>
        ),
      },
      {
        id: 'customer',
        header: t('discrepancies.fields.customer'),
        cell: ({ row }) => <span className="truncate">{row.original.customer.name}</span>,
      },
      {
        id: 'status',
        header: t('discrepancies.fields.status'),
        cell: ({ row: { original: d } }) => (
          <div className="grid gap-0.5">
            <DiscrepancyStatusBadge status={d.status} />
            {d.resolution && (
              <span
                className="text-muted-foreground max-w-56 truncate text-xs"
                title={d.resolution}
              >
                {d.resolution}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'createdAt',
        header: t('discrepancies.fields.reported'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.dateTime(row.original.createdAt)}
          </span>
        ),
      },
      ...(canResolve
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t('common.moreActions')}</span>,
              cell: ({ row: { original: d } }: { row: { original: DiscrepancyDto } }) =>
                d.status === 'OPEN' ? (
                  <Button variant="outline" size="sm" onClick={() => setResolving(d)}>
                    {t('discrepancies.resolve')}
                  </Button>
                ) : null,
            } satisfies ColumnDef<DiscrepancyDto, unknown>,
          ]
        : []),
    ],
    [t, f, canResolve],
  );

  const filtersActive = status !== 'OPEN' || type !== ALL || Boolean(customer);
  const clearFilters = () => {
    setStatus('OPEN');
    setType(ALL);
    setCustomer(null);
  };

  return (
    <>
      <PageHeader title={t('discrepancies.title')} description={t('discrepancies.description')} />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-44" aria-label={t('discrepancies.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('discrepancies.anyStatus')}</SelectItem>
            {DISCREPANCY_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`discrepancyStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="sm:w-44" aria-label={t('discrepancies.fields.type')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('discrepancies.anyType')}</SelectItem>
            {DISCREPANCY_TYPES.map((x) => (
              <SelectItem key={x} value={x}>
                {t(`discrepancyType.${x}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <CustomerCombobox
          value={customer}
          onChange={setCustomer}
          allowClear
          placeholder={t('orders.anyCustomer')}
          aria-label={t('orders.filterByCustomer')}
          className="sm:w-60"
        />
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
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
          data={query.data?.data}
          getRowId={(d) => d.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('discrepancies.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={AlertTriangleIcon}
                title={t('discrepancies.emptyOpen')}
                description={t('discrepancies.emptyOpenDescription')}
              />
            )
          }
        />
      )}
      <ResolveDiscrepancyDialog discrepancy={resolving} onClose={() => setResolving(null)} />
    </>
  );
}
