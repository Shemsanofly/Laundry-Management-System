import { CUSTOMER_TYPES, type CustomerSummaryDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { DownloadIcon, HotelIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { WriteAction } from '@/components/common/write-action';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerCreateDialog } from './customer-create-dialog';

const ALL = '__all';
type SortKey = 'name' | 'code' | 'createdAt';

export function CustomersPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [type, setType] = React.useState(ALL);
  const [status, setStatus] = React.useState<string>('active');
  const [page, setPage] = React.useState(1);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'name', desc: false }]);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);

  React.useEffect(() => setPage(1), [debounced, type, status, sorting]);

  const sort = sorting[0];
  const filters = {
    search: debounced,
    type: type === ALL ? undefined : type,
    status: status === ALL ? undefined : status,
    sort: (sort?.id as SortKey | undefined) ?? 'name',
    order: sort?.desc ? 'desc' : 'asc',
  };
  const query = useQuery({
    queryKey: [...opsKeys.customers, 'list', { ...filters, page }],
    queryFn: ({ signal }) =>
      api<Paginated<CustomerSummaryDto>>('/customers', {
        signal,
        query: { ...filters, page, pageSize: 20 },
      }),
    placeholderData: (prev) => prev,
  });

  const exportCsv = async () => {
    setExporting(true);
    try {
      await download('/customers/export', filters, 'customer-list.csv');
    } catch (err) {
      showApiError(err);
    } finally {
      setExporting(false);
    }
  };

  const columns = React.useMemo<ColumnDef<CustomerSummaryDto, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('customers.fields.name'),
        enableSorting: true,
        cell: ({ row: { original: c } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{c.name}</div>
            <div className="text-muted-foreground truncate text-xs">
              {[c.city, c.email].filter(Boolean).join(' · ') || t(`customerType.${c.type}`)}
            </div>
          </div>
        ),
      },
      {
        id: 'code',
        header: t('customers.fields.code'),
        enableSorting: true,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span>,
      },
      {
        id: 'type',
        header: t('customers.fields.type'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-muted-foreground">{t(`customerType.${row.original.type}`)}</span>
        ),
      },
      {
        id: 'openOrders',
        header: t('customers.fields.openOrders'),
        enableSorting: false,
        cell: ({ row }) => <span className="tabular">{f.number(row.original.openOrders)}</span>,
      },
      {
        id: 'outstanding',
        header: t('customers.fields.outstanding'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular">
            {f.money(row.original.outstanding, row.original.currency)}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('customers.fields.status'),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">{t('customers.active')}</Badge>
          ) : (
            <Badge variant="secondary">{t('customers.inactive')}</Badge>
          ),
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(debounced) || type !== ALL || status !== 'active';
  const clearFilters = () => {
    setSearch('');
    setType(ALL);
    setStatus('active');
  };

  return (
    <>
      <PageHeader
        title={t('customers.title')}
        description={t('customers.description')}
        actions={
          <>
            {can('customers.export') && (
              <Button variant="outline" onClick={() => void exportCsv()} loading={exporting}>
                <DownloadIcon /> {t('customers.export')}
              </Button>
            )}
            {can('customers.create') && (
              <WriteAction>
                <Button onClick={() => setCreateOpen(true)}>
                  <PlusIcon /> {t('customers.add')}
                </Button>
              </WriteAction>
            )}
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative lg:w-72">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('customers.searchPlaceholder')}
            aria-label={t('common.search')}
            className="pl-8"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 lg:flex">
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="lg:w-44" aria-label={t('customers.fields.type')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('customers.anyType')}</SelectItem>
              {CUSTOMER_TYPES.map((ct) => (
                <SelectItem key={ct} value={ct}>
                  {t(`customerType.${ct}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="lg:w-36" aria-label={t('customers.fields.status')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('customers.anyStatus')}</SelectItem>
              <SelectItem value="active">{t('customers.active')}</SelectItem>
              <SelectItem value="inactive">{t('customers.inactive')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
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
          getRowId={(c) => c.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          sorting={sorting}
          onSortingChange={setSorting}
          onRowClick={(c) => void navigate(`/customers/${c.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('customers.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={HotelIcon}
                title={t('customers.empty')}
                description={t('customers.emptyDescription')}
                action={
                  can('customers.create') ? (
                    <WriteAction>
                      <Button size="sm" onClick={() => setCreateOpen(true)}>
                        <PlusIcon /> {t('customers.add')}
                      </Button>
                    </WriteAction>
                  ) : undefined
                }
              />
            )
          }
        />
      )}

      {can('customers.create') && (
        <CustomerCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
      )}
    </>
  );
}
