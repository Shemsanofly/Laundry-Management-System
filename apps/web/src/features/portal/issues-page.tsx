import { DISCREPANCY_STATUSES } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { TriangleAlertIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DiscrepancyStatusBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { portalKeys } from './queries';
import type { PortalIssueDto } from './types';

const ALL = '__all';

/** Missing, damaged and stained linen the laundry recorded on the customer's orders. */
export function PortalIssuesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const [status, setStatus] = React.useState<string>('OPEN');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status]);

  const query = useQuery({
    queryKey: [...portalKeys.issues, { status, page }],
    queryFn: ({ signal }) =>
      api<Paginated<PortalIssueDto>>('/portal/issues', {
        signal,
        query: { status: status === ALL ? undefined : status, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<PortalIssueDto, unknown>[]>(
    () => [
      {
        id: 'issue',
        header: t('portal.issues.fields.issue'),
        cell: ({ row: { original: i } }) => (
          <div className="min-w-0">
            <div className="font-medium">
              {t('discrepancies.summary', {
                count: i.quantity,
                type: t(`discrepancyType.${i.type}`),
              })}
            </div>
            {i.item && <div className="text-muted-foreground truncate text-xs">{i.item}</div>}
          </div>
        ),
      },
      {
        id: 'order',
        header: t('portal.issues.fields.order'),
        cell: ({ row: { original: i } }) => (
          <Link
            to={`/portal/orders/${i.order.id}`}
            className="tabular text-primary hover:underline"
          >
            {i.order.orderNumber}
          </Link>
        ),
      },
      {
        id: 'status',
        header: t('portal.issues.fields.status'),
        cell: ({ row: { original: i } }) => (
          <div className="grid gap-0.5">
            <DiscrepancyStatusBadge status={i.status as (typeof DISCREPANCY_STATUSES)[number]} />
            {(i.resolution ?? i.note) && (
              <span className="text-muted-foreground max-w-72 text-xs">
                {i.resolution ?? i.note}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'date',
        header: t('portal.issues.fields.recorded'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular text-xs">
            {f.dateTime(row.original.createdAt)}
          </span>
        ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <PageHeader title={t('portal.issues.title')} description={t('portal.issues.description')} />
      <div className="mb-3 flex">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-48" aria-label={t('portal.issues.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('portal.common.anyStatus')}</SelectItem>
            {DISCREPANCY_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`discrepancyStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
          getRowId={(i) => i.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          empty={
            <EmptyState
              icon={TriangleAlertIcon}
              title={t('portal.issues.empty')}
              description={t('portal.issues.emptyDescription')}
            />
          }
        />
      )}
    </>
  );
}
