import {
  PURCHASE_ORDER_STATUSES,
  type PurchaseOrderDetailDto,
  type PurchaseOrderSummaryDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { PlusIcon, SearchIcon, ShoppingCartIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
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
import { useAuth } from '@/features/auth/auth-context';
import { dateOnlyAsInstant } from '@/features/finance/money';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { ALL, BranchSelect, PoStatusBadge, SupplierCombobox, type SupplierRef } from './common';
import { PurchaseOrderFormDialog } from './purchase-order-form';
import { invKeys } from './queries';

export function PurchaseOrdersPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [status, setStatus] = React.useState(ALL);
  const [supplier, setSupplier] = React.useState<SupplierRef | null>(null);
  const [branchId, setBranchId] = React.useState<string | null>(null);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [createOpen, setCreateOpen] = React.useState(false);
  React.useEffect(() => setPage(1), [debounced, status, supplier, branchId, from, to]);

  const filters = {
    search: debounced || undefined,
    status: status === ALL ? undefined : status,
    supplierId: supplier?.id,
    branchId: branchId ?? undefined,
    from: from || undefined,
    to: to || undefined,
  };
  const query = useQuery({
    queryKey: [...invKeys.purchaseOrders, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<PurchaseOrderSummaryDto>>('/purchase-orders', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<PurchaseOrderSummaryDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('purchaseOrders.fields.number'),
        cell: ({ row }) => <span className="font-medium">{row.original.poNumber}</span>,
      },
      {
        id: 'supplier',
        header: t('purchaseOrders.fields.supplier'),
        cell: ({ row: { original: p } }) => (
          <div className="min-w-0">
            <div className="truncate">{p.supplier.name}</div>
            <div className="text-muted-foreground text-xs">
              {p.supplier.code} · {p.branch.name}
            </div>
          </div>
        ),
      },
      {
        id: 'date',
        header: t('purchaseOrders.fields.orderDate'),
        cell: ({ row: { original: p } }) => (
          <div className="text-muted-foreground tabular text-xs">
            {f.date(dateOnlyAsInstant(p.orderDate))}
            {p.expectedDate && (
              <div>
                {t('purchaseOrders.expectedOn', {
                  date: f.date(dateOnlyAsInstant(p.expectedDate)),
                })}
              </div>
            )}
          </div>
        ),
      },
      {
        id: 'status',
        header: t('purchaseOrders.fields.status'),
        cell: ({ row }) => <PoStatusBadge status={row.original.status} />,
      },
      {
        id: 'received',
        header: () => <div className="text-right">{t('purchaseOrders.fields.received')}</div>,
        cell: ({ row: { original: p } }) => (
          <div className="tabular text-muted-foreground text-right">
            {f.money(p.receivedValue, 'TZS')}
          </div>
        ),
      },
      {
        id: 'total',
        header: () => <div className="text-right">{t('purchaseOrders.fields.total')}</div>,
        cell: ({ row: { original: p } }) => (
          <div className="tabular text-right font-medium">{f.money(p.total, 'TZS')}</div>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(
    debounced || status !== ALL || supplier || branchId || from || to,
  );
  const clear = () => {
    setSearch('');
    setStatus(ALL);
    setSupplier(null);
    setBranchId(null);
    setFrom('');
    setTo('');
  };

  return (
    <>
      <PageHeader
        title={t('purchaseOrders.title')}
        description={t('purchaseOrders.description')}
        actions={
          can('purchase_orders.create') && (
            <Button onClick={() => setCreateOpen(true)}>
              <PlusIcon /> {t('purchaseOrders.create')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-56">
          <Label htmlFor="po-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="po-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('purchaseOrders.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        {can('suppliers.view') && (
          <div className="grid gap-1.5 lg:w-60">
            <Label htmlFor="po-filter-supplier" className="text-muted-foreground text-xs">
              {t('purchaseOrders.fields.supplier')}
            </Label>
            <SupplierCombobox
              value={supplier}
              onChange={setSupplier}
              clearable
              placeholder={t('purchaseOrders.anySupplier')}
              control={{
                id: 'po-filter-supplier',
                'aria-invalid': undefined,
                'aria-describedby': undefined,
              }}
            />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="po-filter-branch" className="text-muted-foreground text-xs">
            {t('purchaseOrders.fields.branch')}
          </Label>
          <BranchSelect
            value={branchId}
            onChange={setBranchId}
            allLabel={t('inventory.allBranches')}
            className="lg:w-44"
            control={{
              id: 'po-filter-branch',
              'aria-invalid': undefined,
              'aria-describedby': undefined,
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="po-filter-status" className="text-muted-foreground text-xs">
            {t('purchaseOrders.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="po-filter-status" className="lg:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('purchaseOrders.anyStatus')}</SelectItem>
              {PURCHASE_ORDER_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`purchaseOrders.status.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="po-filter-from" className="text-muted-foreground text-xs">
            {t('inventory.from')}
          </Label>
          <Input
            id="po-filter-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="po-filter-to" className="text-muted-foreground text-xs">
            {t('inventory.to')}
          </Label>
          <Input
            id="po-filter-to"
            type="date"
            className="lg:w-40"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clear}>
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
          getRowId={(p) => p.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(p) => void navigate(`/purchase-orders/${p.id}`)}
          empty={
            <EmptyState
              icon={filtersActive ? SearchIcon : ShoppingCartIcon}
              title={filtersActive ? t('purchaseOrders.noMatches') : t('purchaseOrders.empty')}
              description={
                filtersActive
                  ? t('common.tryDifferentFilters')
                  : t('purchaseOrders.emptyDescription')
              }
            />
          }
        />
      )}
      <PurchaseOrderFormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={(po: PurchaseOrderDetailDto) => void navigate(`/purchase-orders/${po.id}`)}
      />
    </>
  );
}
