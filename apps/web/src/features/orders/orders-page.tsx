import {
  ORDER_LANES,
  ORDER_STATUSES,
  type CustomerDto,
  type OrderSummaryDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import {
  ClipboardListIcon,
  DownloadIcon,
  KanbanSquareIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
  ZapIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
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
import { Switch } from '@/components/ui/switch';
import { FilterTabs, FilterTabsList, FilterTabsTrigger } from '@/components/ui/tabs';
import { useBranches } from '@/features/admin-queries';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useWriteAccess } from '@/features/auth/use-subscription';
import { OrderStatusBadge, PriorityBadge } from '@/features/ops/badges';
import { opsKeys } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerCombobox, type CustomerChoice } from './customer-combobox';
import { dayBoundary } from './order-helpers';
import { OrdersBoard } from './orders-board';

const ALL = '__all';

export function OrdersPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { readOnly } = useWriteAccess();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'board' ? 'board' : 'list';
  const branches = useBranches();

  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  // Filters start from the URL so dashboard and customer links open a filtered view.
  const [status, setStatus] = React.useState(() => {
    const v = params.get('status');
    return v && (ORDER_STATUSES as readonly string[]).includes(v) ? v : ALL;
  });
  const [lane, setLane] = React.useState(() => {
    const v = params.get('lane');
    return v && ORDER_LANES.some((l) => l.key === v) ? v : ALL;
  });
  const [branchId, setBranchId] = React.useState(ALL);
  const [customer, setCustomer] = React.useState<CustomerChoice | null>(() => {
    const id = params.get('customerId');
    return id ? { id, code: '', name: t('orders.selectedCustomer') } : null;
  });
  const [overdue, setOverdue] = React.useState(() => params.get('overdue') === 'true');
  const [dueOn, setDueOn] = React.useState(() => {
    const v = params.get('dueOn');
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
  });
  const [uninvoiced, setUninvoiced] = React.useState(false);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [exporting, setExporting] = React.useState(false);

  const filters = React.useMemo(
    () => ({
      search: debounced,
      status: status === ALL ? undefined : status,
      lane: lane === ALL ? undefined : lane,
      branchId: branchId === ALL ? undefined : branchId,
      customerId: customer?.id,
      overdue: overdue ? 'true' : undefined,
      dueOn: dueOn || undefined,
      uninvoiced: uninvoiced ? 'true' : undefined,
      from: dayBoundary(from, tz),
      to: dayBoundary(to, tz, true),
      sort: sorting[0]?.id ?? 'createdAt',
      order: sorting[0]?.desc ? 'desc' : 'asc',
    }),
    [
      debounced,
      status,
      lane,
      branchId,
      customer,
      overdue,
      dueOn,
      uninvoiced,
      from,
      to,
      sorting,
      tz,
    ],
  );

  React.useEffect(() => setPage(1), [filters]);

  // Name the customer passed in the URL.
  const presetCustomerId = params.get('customerId');
  const presetCustomer = useQuery({
    queryKey: opsKeys.customer(presetCustomerId ?? ''),
    queryFn: () => api<CustomerDto>(`/customers/${presetCustomerId}`),
    enabled: Boolean(presetCustomerId) && can('customers.view'),
  });
  React.useEffect(() => {
    const c = presetCustomer.data;
    if (c)
      setCustomer((cur) => (cur?.id === c.id ? { id: c.id, code: c.code, name: c.name } : cur));
  }, [presetCustomer.data]);

  // Keep the shareable filters in the URL.
  React.useEffect(() => {
    setParams(
      (p) => {
        const set = (key: string, value: string | undefined) => {
          if (value) p.set(key, value);
          else p.delete(key);
        };
        set('status', status === ALL ? undefined : status);
        set('lane', lane === ALL ? undefined : lane);
        set('overdue', overdue ? 'true' : undefined);
        set('dueOn', dueOn || undefined);
        set('customerId', customer?.id);
        return p;
      },
      { replace: true },
    );
  }, [status, lane, overdue, dueOn, customer, setParams]);

  const query = useQuery({
    queryKey: [...opsKeys.orders, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<OrderSummaryDto>>('/orders', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
    enabled: view === 'list',
  });

  const columns = React.useMemo<ColumnDef<OrderSummaryDto, unknown>[]>(
    () => [
      {
        id: 'orderNumber',
        header: t('orders.fields.number'),
        enableSorting: true,
        cell: ({ row: { original: o } }) => (
          <div className="flex items-center gap-1.5">
            <span className="tabular font-medium">{o.orderNumber}</span>
            {o.isExpress && (
              <ZapIcon className="text-warning size-3.5" aria-label={t('orders.express')} />
            )}
          </div>
        ),
      },
      {
        id: 'customer',
        header: t('orders.fields.customer'),
        enableSorting: false,
        cell: ({ row: { original: o } }) => (
          <div className="min-w-0">
            <div className="truncate">{o.customer.name}</div>
            <div className="text-muted-foreground truncate text-xs">
              {o.location?.name ?? o.branch.name}
            </div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('orders.fields.status'),
        enableSorting: false,
        cell: ({ row: { original: o } }) => (
          <div className="flex flex-wrap items-center gap-1">
            <OrderStatusBadge status={o.status} />
            <PriorityBadge priority={o.priority} />
            {o.openDiscrepancies > 0 && (
              <Badge variant="warning">
                {t('orders.issuesCount', { count: o.openDiscrepancies })}
              </Badge>
            )}
          </div>
        ),
      },
      {
        id: 'pieces',
        header: t('orders.fields.pieces'),
        enableSorting: false,
        cell: ({ row }) => <span className="tabular">{f.number(row.original.pieces)}</span>,
      },
      {
        id: 'dueAt',
        header: t('orders.fields.dueAt'),
        enableSorting: true,
        cell: ({ row: { original: o } }) => (
          <span
            className={
              o.isOverdue ? 'text-destructive tabular font-medium' : 'text-muted-foreground tabular'
            }
          >
            {f.dateTime(o.dueAt)}
            {o.isOverdue && <span className="sr-only"> ({t('orders.overdue')})</span>}
          </span>
        ),
      },
      {
        id: 'subtotal',
        header: t('orders.fields.value'),
        enableSorting: false,
        cell: ({ row: { original: o } }) => (
          <span className="tabular">{f.money(o.subtotal, o.currency)}</span>
        ),
      },
      {
        id: 'invoice',
        header: t('orders.fields.invoice'),
        enableSorting: false,
        cell: ({ row: { original: o } }) =>
          o.invoice ? (
            <span className="tabular text-muted-foreground">
              {o.invoice.invoiceNumber ?? t('orders.draftInvoice')}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'createdAt',
        header: t('orders.fields.created'),
        enableSorting: true,
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">{f.date(row.original.createdAt)}</span>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive =
    Boolean(debounced) ||
    status !== ALL ||
    lane !== ALL ||
    branchId !== ALL ||
    Boolean(customer) ||
    overdue ||
    Boolean(dueOn) ||
    uninvoiced ||
    Boolean(from) ||
    Boolean(to);
  const clearFilters = () => {
    setSearch('');
    setStatus(ALL);
    setLane(ALL);
    setBranchId(ALL);
    setCustomer(null);
    setOverdue(false);
    setDueOn('');
    setUninvoiced(false);
    setFrom('');
    setTo('');
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await download('/orders/export', filters, 'orders-export.csv');
    } catch (err) {
      showApiError(err);
    } finally {
      setExporting(false);
    }
  };

  const setView = (v: string) =>
    setParams(
      (p) => {
        if (v === 'board') p.set('view', 'board');
        else p.delete('view');
        return p;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader
        title={t('orders.title')}
        description={t('orders.description')}
        actions={
          <>
            <FilterTabs value={view} onValueChange={setView}>
              <FilterTabsList aria-label={t('orders.viewLabel')}>
                <FilterTabsTrigger value="list">
                  <ListIcon /> {t('orders.listView')}
                </FilterTabsTrigger>
                <FilterTabsTrigger value="board">
                  <KanbanSquareIcon /> {t('orders.boardView')}
                </FilterTabsTrigger>
              </FilterTabsList>
            </FilterTabs>
            {view === 'list' && can('orders.export') && (
              <Button variant="outline" onClick={() => void exportCsv()} loading={exporting}>
                <DownloadIcon /> {t('orders.export')}
              </Button>
            )}
            {can('orders.create') &&
              (readOnly ? (
                <WriteAction>
                  <Button>
                    <PlusIcon /> {t('orders.new')}
                  </Button>
                </WriteAction>
              ) : (
                <Button asChild>
                  <Link to="/orders/new">
                    <PlusIcon /> {t('orders.new')}
                  </Link>
                </Button>
              ))}
          </>
        }
      />

      {view === 'board' ? (
        <>
          <div className="mb-3 flex gap-2">
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger className="w-48" aria-label={t('orders.fields.branch')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('orders.anyBranch')}</SelectItem>
                {branches.data?.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <OrdersBoard
            branchId={branchId === ALL ? undefined : branchId}
            focusLane={lane === ALL ? undefined : lane}
          />
        </>
      ) : (
        <>
          <div className="mb-3 grid gap-2">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
              <div className="relative lg:w-72">
                <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('orders.searchPlaceholder')}
                  aria-label={t('common.search')}
                  className="pl-8"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex">
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger className="lg:w-44" aria-label={t('orders.fields.status')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{t('orders.anyStatus')}</SelectItem>
                    {ORDER_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {t(`orderStatus.${s}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={lane} onValueChange={setLane}>
                  <SelectTrigger className="lg:w-36" aria-label={t('orders.fields.stage')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{t('orders.anyStage')}</SelectItem>
                    {ORDER_LANES.map((l) => (
                      <SelectItem key={l.key} value={l.key}>
                        {t(`orderLane.${l.key}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={branchId} onValueChange={setBranchId}>
                  <SelectTrigger className="lg:w-40" aria-label={t('orders.fields.branch')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{t('orders.anyBranch')}</SelectItem>
                    {branches.data?.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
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
                  className="lg:w-52"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <label className="flex items-center gap-2">
                <span className="text-muted-foreground">{t('orders.from')}</span>
                <Input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(e) => setFrom(e.target.value)}
                  className="h-8 w-40"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-muted-foreground">{t('orders.to')}</span>
                <Input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(e) => setTo(e.target.value)}
                  className="h-8 w-40"
                />
              </label>
              {dueOn && (
                <Badge variant="info" className="gap-1 py-1 pr-1">
                  {t('orders.dueOnChip', { date: f.date(`${dueOn}T12:00:00Z`) })}
                  <button
                    type="button"
                    onClick={() => setDueOn('')}
                    aria-label={t('orders.removeDueOn')}
                    className="hover:bg-info/20 rounded-sm p-0.5"
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              )}
              <label className="flex items-center gap-2">
                <Switch checked={overdue} onCheckedChange={setOverdue} />
                {t('orders.overdueOnly')}
              </label>
              <label className="flex items-center gap-2">
                <Switch checked={uninvoiced} onCheckedChange={setUninvoiced} />
                {t('orders.uninvoicedOnly')}
              </label>
              {filtersActive && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <XIcon /> {t('common.clearFilters')}
                </Button>
              )}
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
              sorting={sorting}
              onSortingChange={setSorting}
              onRowClick={(o) => navigate(`/orders/${o.id}`)}
              empty={
                filtersActive ? (
                  <EmptyState
                    icon={SearchIcon}
                    title={t('orders.noMatches')}
                    description={t('common.tryDifferentFilters')}
                    action={
                      <Button variant="outline" size="sm" onClick={clearFilters}>
                        {t('common.clearFilters')}
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    icon={ClipboardListIcon}
                    title={t('orders.empty')}
                    description={t('orders.emptyDescription')}
                    action={
                      can('orders.create') ? (
                        <Button asChild size="sm">
                          <Link to="/orders/new">
                            <PlusIcon /> {t('orders.new')}
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                )
              }
            />
          )}
        </>
      )}
    </>
  );
}
