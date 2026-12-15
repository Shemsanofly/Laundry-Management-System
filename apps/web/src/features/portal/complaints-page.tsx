import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { MessageSquareWarningIcon, PlusIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { FilterTabs, FilterTabsList, FilterTabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { ComplaintStatusBadge } from './badges';
import { ComplaintCreateDialog } from './complaint-create-dialog';
import { portalKeys } from './queries';
import type { ComplaintDto } from './types';

const VIEWS = ['open', 'all'] as const;

export function PortalComplaintsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [view, setView] = React.useState<(typeof VIEWS)[number]>('open');
  const [page, setPage] = React.useState(1);
  const [creating, setCreating] = React.useState(false);

  React.useEffect(() => setPage(1), [view]);

  const query = useQuery({
    queryKey: [...portalKeys.complaints, { view, page }],
    queryFn: ({ signal }) =>
      api<Paginated<ComplaintDto>>('/portal/complaints', {
        signal,
        query: { status: view === 'open' ? 'open' : undefined, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<ComplaintDto, unknown>[]>(
    () => [
      {
        id: 'subject',
        header: t('complaints.fields.subject'),
        cell: ({ row: { original: c } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{c.subject}</div>
            <div className="text-muted-foreground tabular truncate text-xs">
              {[c.complaintNumber, t(`complaintCategory.${c.category}`), c.order?.orderNumber]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('complaints.fields.status'),
        cell: ({ row }) => <ComplaintStatusBadge status={row.original.status} />,
      },
      {
        id: 'messages',
        header: t('complaints.fields.messages'),
        cell: ({ row }) => <span className="tabular">{row.original.messageCount}</span>,
      },
      {
        id: 'activity',
        header: t('complaints.fields.lastActivity'),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {f.relative(row.original.lastActivityAt)}
          </span>
        ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <PageHeader
        title={t('portal.complaints.title')}
        description={t('portal.complaints.description')}
        actions={
          can('portal.create') && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon /> {t('portal.complaints.new')}
            </Button>
          )
        }
      />
      <FilterTabs value={view} onValueChange={(v) => setView(v as (typeof VIEWS)[number])}>
        <FilterTabsList className="mb-3">
          {VIEWS.map((v) => (
            <FilterTabsTrigger key={v} value={v}>
              {t(`portal.complaints.views.${v}`)}
            </FilterTabsTrigger>
          ))}
        </FilterTabsList>
      </FilterTabs>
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
          getRowId={(c) => c.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(c) => void navigate(`/portal/complaints/${c.id}`)}
          empty={
            <EmptyState
              icon={MessageSquareWarningIcon}
              title={t('portal.complaints.empty')}
              description={t('portal.complaints.emptyDescription')}
            />
          }
        />
      )}
      <ComplaintCreateDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
