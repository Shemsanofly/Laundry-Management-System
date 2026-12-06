import { COLLECTION_REQUEST_STATUSES } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { PackageCheckIcon, PlusIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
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
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { RequestStatusBadge } from './badges';
import { invalidatePortal, portalKeys } from './queries';
import { RequestCreateDialog } from './request-create-dialog';
import type { CollectionRequestDto } from './types';

const ALL = '__all';

export function PortalRequestsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [status, setStatus] = React.useState<string>(ALL);
  const [page, setPage] = React.useState(1);
  const [creating, setCreating] = React.useState(false);
  const canCreate = can('portal.create');

  React.useEffect(() => setPage(1), [status]);

  const query = useQuery({
    queryKey: [...portalKeys.requests, { status, page }],
    queryFn: ({ signal }) =>
      api<Paginated<CollectionRequestDto>>('/portal/collection-requests', {
        signal,
        query: { status: status === ALL ? undefined : status, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const cancel = useMutation({
    mutationFn: (r: CollectionRequestDto) =>
      api<CollectionRequestDto>(`/portal/collection-requests/${r.id}/cancel`, { method: 'POST' }),
    onSuccess: (r) => {
      invalidatePortal(qc);
      toast.success(t('portal.requests.cancelled', { number: r.requestNumber }));
    },
  });

  const askCancel = React.useCallback(
    (r: CollectionRequestDto) =>
      confirm({
        title: t('portal.requests.cancelTitle', { number: r.requestNumber }),
        description: t('portal.requests.cancelDescription'),
        destructive: true,
        confirmLabel: t('portal.requests.cancel'),
        onConfirm: async () => {
          try {
            await cancel.mutateAsync(r);
          } catch (err) {
            showApiError(err);
            throw err;
          }
        },
      }),
    [confirm, cancel, t],
  );

  const columns = React.useMemo<ColumnDef<CollectionRequestDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('portal.requests.fields.number'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="tabular font-medium">{r.requestNumber}</div>
            <div className="text-muted-foreground truncate text-xs">{r.location?.name}</div>
          </div>
        ),
      },
      {
        id: 'date',
        header: t('portal.requests.fields.date'),
        cell: ({ row: { original: r } }) => (
          <div className="grid gap-0.5">
            <span className="tabular">{f.date(r.requestedDate)}</span>
            <span className="text-muted-foreground text-xs">
              {t(`collectionWindow.${r.timeWindow}`)}
              {r.isExpress && (
                <Badge variant="warning" className="ml-1.5">
                  {t('portal.common.express')}
                </Badge>
              )}
            </span>
          </div>
        ),
      },
      {
        id: 'pieces',
        header: t('portal.requests.fields.estimate'),
        cell: ({ row: { original: r } }) =>
          r.estimatedPieces ? (
            <span
              className="tabular"
              title={r.lines.map((l) => `${l.quantity} × ${l.linenCategory.name}`).join(', ')}
            >
              {t('portal.common.pieces', { count: r.estimatedPieces })}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'status',
        header: t('portal.requests.fields.status'),
        cell: ({ row: { original: r } }) => (
          <div className="grid gap-0.5">
            <RequestStatusBadge status={r.status} />
            {r.order && (
              <Link
                to={`/portal/orders/${r.order.id}`}
                className="tabular text-primary text-xs hover:underline"
              >
                {r.order.orderNumber}
              </Link>
            )}
            {r.declineReason && (
              <span className="text-muted-foreground max-w-64 text-xs">{r.declineReason}</span>
            )}
          </div>
        ),
      },
      {
        id: 'createdAt',
        header: t('portal.requests.fields.requested'),
        cell: ({ row: { original: r } }) => (
          <span className="text-muted-foreground text-xs">
            {f.dateTime(r.createdAt)}
            {r.requestedBy && <span className="block">{r.requestedBy.name}</span>}
          </span>
        ),
      },
      ...(canCreate
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t('common.moreActions')}</span>,
              cell: ({ row: { original: r } }: { row: { original: CollectionRequestDto } }) =>
                r.status === 'REQUESTED' ? (
                  <Button variant="ghost" size="sm" onClick={() => void askCancel(r)}>
                    {t('portal.requests.cancel')}
                  </Button>
                ) : null,
            } satisfies ColumnDef<CollectionRequestDto, unknown>,
          ]
        : []),
    ],
    [t, f, canCreate, askCancel],
  );

  return (
    <>
      <PageHeader
        title={t('portal.requests.title')}
        description={t('portal.requests.description')}
        actions={
          canCreate && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon /> {t('portal.requests.new')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-48" aria-label={t('portal.requests.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('portal.common.anyStatus')}</SelectItem>
            {COLLECTION_REQUEST_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`requestStatus.${s}`)}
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
          getRowId={(r) => r.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          empty={
            <EmptyState
              icon={PackageCheckIcon}
              title={t('portal.requests.empty')}
              description={t('portal.requests.emptyDescription')}
              action={
                canCreate && (
                  <Button size="sm" onClick={() => setCreating(true)}>
                    <PlusIcon /> {t('portal.requests.new')}
                  </Button>
                )
              }
            />
          }
        />
      )}
      <RequestCreateDialog open={creating} onClose={() => setCreating(false)} />
      {dialog}
    </>
  );
}
