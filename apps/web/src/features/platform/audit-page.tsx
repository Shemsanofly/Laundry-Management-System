import type { Paginated, PlatformAuditEntryDto } from '@linenflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ScrollTextIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useDebounce } from '@/hooks/use-debounce';
import { platformApi } from '@/lib/platform-api';
import { useAuditColumns } from './tenant-detail-page';

const ALL = '__all';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function AuditPage() {
  const { t } = useTranslation();
  const [action, setAction] = React.useState('');
  const debounced = useDebounce(action.trim(), 400);
  const [operatorId, setOperatorId] = React.useState<string>(ALL);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced, operatorId, from, to]);
  const operators = useQuery({
    queryKey: ['platform', 'audit', 'operators'],
    queryFn: ({ signal }) =>
      platformApi<{ data: { id: string; name: string; email: string }[] }>('/audit/operators', {
        signal,
      }),
    select: (r) => r.data,
  });
  const query = useQuery({
    queryKey: ['platform', 'audit', 'list', { debounced, operatorId, from, to, page }],
    queryFn: ({ signal }) =>
      platformApi<Paginated<PlatformAuditEntryDto>>('/audit', {
        signal,
        query: {
          action: debounced || undefined,
          operatorId: operatorId === ALL ? undefined : operatorId,
          from: DATE.test(from) ? from : undefined,
          to: DATE.test(to) ? to : undefined,
          page,
          pageSize: 50,
        },
      }),
    placeholderData: keepPreviousData,
    // The trail must show what just happened (e.g. an operator disabled a moment ago), not a
    // copy cached on an earlier visit.
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const columns = useAuditColumns(true);
  const filtersActive = Boolean(action) || operatorId !== ALL || Boolean(from) || Boolean(to);

  return (
    <>
      <PageHeader title={t('platform.audit.title')} description={t('platform.audit.description')} />
      <div className="mb-3 flex flex-col flex-wrap gap-2 sm:flex-row sm:items-end">
        <div className="relative sm:w-64">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('platform.audit.actionFilter')}
            aria-label={t('platform.audit.actionFilter')}
            value={action}
            onChange={(e) => setAction(e.target.value)}
          />
        </div>
        <Select value={operatorId} onValueChange={setOperatorId}>
          <SelectTrigger className="sm:w-52" aria-label={t('platform.audit.operator')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.audit.anyOperator')}</SelectItem>
            {operators.data?.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="grid gap-1">
          <Label htmlFor="audit-from" className="text-xs">
            {t('platform.revenue.from')}
          </Label>
          <Input
            id="audit-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-to" className="text-xs">
            {t('platform.revenue.to')}
          </Label>
          <Input id="audit-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {filtersActive && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setAction('');
              setOperatorId(ALL);
              setFrom('');
              setTo('');
            }}
          >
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
          getRowId={(r) => r.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          empty={
            <EmptyState
              icon={ScrollTextIcon}
              title={t('platform.audit.empty')}
              description={filtersActive ? t('common.tryDifferentFilters') : undefined}
            />
          }
        />
      )}
    </>
  );
}
