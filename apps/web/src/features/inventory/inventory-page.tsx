import {
  INVENTORY_CATEGORIES,
  STOCK_MOVEMENT_TYPES,
  type InventoryItemDto,
  type StockLevelDto,
  type StockMovementDto,
  type StockValuationDto,
} from '@linenflow/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  BoxesIcon,
  ChevronDownIcon,
  DownloadIcon,
  HistoryIcon,
  PackagePlusIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { cn } from '@/lib/utils';
import { ALL, BranchSelect, ItemCombobox, LowStockBadge, type ItemRef } from './common';
import { useInventoryFormat } from './format';
import { ItemDialog, NEW_ITEM } from './item-dialog';
import { invKeys } from './queries';
import { ReorderLevelDialog, StockActionDialog, type StockAction } from './stock-dialogs';

type Tab = 'stock' | 'items' | 'movements';
const TABS: Tab[] = ['stock', 'items', 'movements'];

export function InventoryPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : 'stock';
  const [action, setAction] = React.useState<StockAction | null>(null);
  const [actionItem, setActionItem] = React.useState<ItemRef | null>(null);
  const [branchId, setBranchId] = React.useState<string | null>(null);
  const [editingItem, setEditingItem] = React.useState<InventoryItemDto | typeof NEW_ITEM | null>(
    null,
  );

  const actions: { key: StockAction; allowed: boolean }[] = [
    { key: 'consumption', allowed: can('inventory.edit') },
    { key: 'transfer', allowed: can('inventory.edit') },
    { key: 'opening', allowed: can('inventory.create') },
    { key: 'adjustment', allowed: can('inventory.approve') },
  ];
  const allowedActions = actions.filter((a) => a.allowed);
  const open = (a: StockAction, item: ItemRef | null = null) => {
    setActionItem(item);
    setAction(a);
  };

  return (
    <>
      <PageHeader
        title={t('inventory.title')}
        description={t('inventory.description')}
        actions={
          <>
            {can('inventory.create') && (
              <Button variant="outline" onClick={() => setEditingItem(NEW_ITEM)}>
                <PlusIcon /> {t('inventory.items.add')}
              </Button>
            )}
            {allowedActions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button>
                    <PackagePlusIcon /> {t('inventory.actions.record')}
                    <ChevronDownIcon className="opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {allowedActions.map((a) => (
                    <DropdownMenuItem key={a.key} onSelect={() => open(a.key)}>
                      {t(`inventory.actions.${a.key}`)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      <Tabs
        value={tab}
        onValueChange={(v) =>
          setParams(
            (p) => {
              p.set('tab', v);
              return p;
            },
            { replace: true },
          )
        }
      >
        <TabsList className="mb-4">
          <TabsTrigger value="stock">{t('inventory.tabs.stock')}</TabsTrigger>
          <TabsTrigger value="items">{t('inventory.tabs.items')}</TabsTrigger>
          <TabsTrigger value="movements">{t('inventory.tabs.movements')}</TabsTrigger>
        </TabsList>
        <TabsContent value="stock">
          <StockTab
            branchId={branchId}
            onBranchChange={setBranchId}
            onAdjust={can('inventory.approve') ? (item) => open('adjustment', item) : undefined}
          />
        </TabsContent>
        <TabsContent value="items">
          <ItemsTab onOpen={setEditingItem} />
        </TabsContent>
        <TabsContent value="movements">
          <MovementsTab />
        </TabsContent>
      </Tabs>
      <StockActionDialog
        action={action}
        branchId={branchId}
        item={actionItem}
        onClose={() => setAction(null)}
      />
      <ItemDialog item={editingItem} onClose={() => setEditingItem(null)} />
    </>
  );
}

// ── Stock ─────────────────────────────────────────────────────────────────

function StockTab({
  branchId,
  onBranchChange,
  onAdjust,
}: {
  branchId: string | null;
  onBranchChange: (id: string | null) => void;
  onAdjust?: (item: ItemRef) => void;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const fmt = useInventoryFormat();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [category, setCategory] = React.useState(ALL);
  const [lowOnly, setLowOnly] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [reorder, setReorder] = React.useState<StockLevelDto | null>(null);
  React.useEffect(() => setPage(1), [debounced, category, lowOnly, branchId]);

  const filters = {
    branchId: branchId ?? undefined,
    category: category === ALL ? undefined : category,
    lowOnly: lowOnly ? 'true' : undefined,
    search: debounced || undefined,
  };
  const query = useQuery({
    queryKey: [...invKeys.stock, filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<StockLevelDto>>('/inventory/stock', {
        signal,
        query: { ...filters, page, pageSize: 50 },
      }),
    placeholderData: (prev) => prev,
  });
  const valuation = useQuery({
    queryKey: [...invKeys.valuation, branchId],
    queryFn: ({ signal }) =>
      api<StockValuationDto>('/inventory/valuation', {
        signal,
        query: { branchId: branchId ?? undefined },
      }),
  });
  const exportCsv = useMutation({
    mutationFn: () => download('/inventory/stock/export', filters, 'stock.csv'),
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<StockLevelDto, unknown>[]>(
    () => [
      {
        id: 'item',
        header: t('inventory.fields.item'),
        cell: ({ row: { original: l } }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{l.item.name}</span>
              {l.isLow && <LowStockBadge />}
            </div>
            <div className="text-muted-foreground text-xs">
              <span className="font-mono">{l.item.sku}</span> ·{' '}
              {t(`inventory.category.${l.item.category}`)}
            </div>
          </div>
        ),
      },
      {
        id: 'branch',
        header: t('inventory.fields.branch'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.branch.name}</span>
        ),
      },
      {
        id: 'quantity',
        header: () => <div className="text-right">{t('inventory.stock.onHand')}</div>,
        cell: ({ row: { original: l } }) => (
          <div className={cn('tabular text-right font-medium', l.isLow && 'text-destructive')}>
            {fmt.qtyUnit(l.quantity, l.item.unit)}
          </div>
        ),
      },
      {
        id: 'reorder',
        header: () => <div className="text-right">{t('inventory.fields.reorderLevel')}</div>,
        cell: ({ row: { original: l } }) => (
          <div className="tabular text-muted-foreground text-right">
            {l.reorderLevel ? fmt.qtyUnit(l.reorderLevel, l.item.unit) : '—'}
            {l.reorderLevel && !l.branchReorderLevel && (
              <span className="block text-[11px]">{t('inventory.stock.itemDefault')}</span>
            )}
          </div>
        ),
      },
      {
        id: 'avgCost',
        header: () => <div className="text-right">{t('inventory.stock.averageCost')}</div>,
        cell: ({ row: { original: l } }) => (
          <div className="tabular text-right">{fmt.unitCost(l.averageCost)}</div>
        ),
      },
      {
        id: 'value',
        header: () => <div className="text-right">{t('inventory.stock.value')}</div>,
        cell: ({ row: { original: l } }) => (
          <div className="tabular text-right">{f.money(l.value, 'TZS')}</div>
        ),
      },
      ...(onAdjust
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t('common.moreActions')}</span>,
              cell: ({ row: { original: l } }: { row: { original: StockLevelDto } }) => (
                <div className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAdjust(l.item);
                    }}
                  >
                    {t('inventory.actions.adjust')}
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<StockLevelDto, unknown>,
          ]
        : []),
    ],
    [t, f, fmt, onAdjust],
  );

  const filtersActive = Boolean(debounced) || category !== ALL || lowOnly;
  const clear = () => {
    setSearch('');
    setCategory(ALL);
    setLowOnly(false);
  };

  return (
    <div className="grid gap-4">
      <ValuationSummary data={valuation.data} loading={valuation.isLoading} />
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="stock-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="stock-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('inventory.items.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="stock-branch" className="text-muted-foreground text-xs">
            {t('inventory.fields.branch')}
          </Label>
          <BranchSelect
            value={branchId}
            onChange={onBranchChange}
            allLabel={t('inventory.allBranches')}
            className="lg:w-48"
            control={{
              id: 'stock-branch',
              'aria-invalid': undefined,
              'aria-describedby': undefined,
            }}
          />
        </div>
        <CategoryFilter id="stock-category" value={category} onChange={setCategory} />
        <div className="flex h-9 items-center gap-2">
          <Switch id="stock-low" checked={lowOnly} onCheckedChange={setLowOnly} />
          <Label htmlFor="stock-low">{t('inventory.stock.lowOnly')}</Label>
        </div>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <XIcon /> {t('common.clearFilters')}
          </Button>
        )}
        {can('inventory.export') && (
          <Button
            variant="outline"
            size="sm"
            className="lg:ml-auto"
            loading={exportCsv.isPending}
            onClick={() => exportCsv.mutate()}
          >
            <DownloadIcon /> {t('inventory.stock.export')}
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
          getRowId={(l) => l.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={can('inventory.edit') ? setReorder : undefined}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('inventory.stock.noMatches')}
                description={t('common.tryDifferentFilters')}
              />
            ) : (
              <EmptyState
                icon={BoxesIcon}
                title={t('inventory.stock.empty')}
                description={t('inventory.stock.emptyDescription')}
              />
            )
          }
        />
      )}
      {can('inventory.edit') && (
        <p className="text-muted-foreground text-xs">{t('inventory.stock.rowHint')}</p>
      )}
      <ReorderLevelDialog level={reorder} onClose={() => setReorder(null)} />
    </div>
  );
}

function ValuationSummary({
  data,
  loading,
}: {
  data: StockValuationDto | undefined;
  loading: boolean;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (loading) return <Skeleton className="h-[84px] rounded-xl" />;
  if (!data) return null;
  const top = [...data.categories].sort((a, b) => Number(b.value) - Number(a.value)).slice(0, 3);
  return (
    <section aria-label={t('inventory.valuation.title')} className="grid gap-4 sm:grid-cols-4">
      <Card>
        <CardContent>
          <p className="text-muted-foreground text-[13px]">{t('inventory.valuation.total')}</p>
          <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">
            {f.money(data.total, 'TZS')}
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">{t('inventory.valuation.method')}</p>
        </CardContent>
      </Card>
      {top.map((c) => (
        <Card key={c.category}>
          <CardContent>
            <p className="text-muted-foreground text-[13px]">
              {t(`inventory.category.${c.category}`)}
            </p>
            <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">
              {f.money(c.value, 'TZS')}
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {t('inventory.valuation.lines', { count: c.lines })}
            </p>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

function CategoryFilter({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-muted-foreground text-xs">
        {t('inventory.fields.category')}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="lg:w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('inventory.anyCategory')}</SelectItem>
          {INVENTORY_CATEGORIES.map((c) => (
            <SelectItem key={c} value={c}>
              {t(`inventory.category.${c}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// ── Items ─────────────────────────────────────────────────────────────────

function ItemsTab({ onOpen }: { onOpen: (item: InventoryItemDto) => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const fmt = useInventoryFormat();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [category, setCategory] = React.useState(ALL);
  const [includeInactive, setIncludeInactive] = React.useState(false);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced, category, includeInactive]);

  const filters = {
    search: debounced || undefined,
    category: category === ALL ? undefined : category,
    includeInactive: includeInactive ? 'true' : undefined,
  };
  const query = useQuery({
    queryKey: [...invKeys.items, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<InventoryItemDto>>('/inventory/items', {
        signal,
        query: { ...filters, page, pageSize: 50 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<InventoryItemDto, unknown>[]>(
    () => [
      {
        id: 'sku',
        header: t('inventory.fields.sku'),
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.sku}</span>,
      },
      {
        id: 'name',
        header: t('inventory.fields.name'),
        cell: ({ row: { original: i } }) => (
          <div className="flex items-center gap-2">
            <span className="font-medium">{i.name}</span>
            {!i.isActive && <Badge variant="secondary">{t('inventory.items.inactive')}</Badge>}
          </div>
        ),
      },
      {
        id: 'category',
        header: t('inventory.fields.category'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {t(`inventory.category.${row.original.category}`)}
          </span>
        ),
      },
      {
        id: 'quantity',
        header: () => <div className="text-right">{t('inventory.stock.onHand')}</div>,
        cell: ({ row: { original: i } }) => (
          <div className="tabular text-right">{fmt.qtyUnit(i.quantity, i.unit)}</div>
        ),
      },
      {
        id: 'value',
        header: () => <div className="text-right">{t('inventory.stock.value')}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right">{f.money(row.original.value, 'TZS')}</div>
        ),
      },
    ],
    [t, f, fmt],
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="items-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="items-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('inventory.items.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <CategoryFilter id="items-category" value={category} onChange={setCategory} />
        <div className="flex h-9 items-center gap-2">
          <Switch
            id="items-inactive"
            checked={includeInactive}
            onCheckedChange={setIncludeInactive}
          />
          <Label htmlFor="items-inactive">{t('inventory.items.showInactive')}</Label>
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
          getRowId={(i) => i.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={onOpen}
          empty={
            <EmptyState
              icon={BoxesIcon}
              title={t('inventory.items.empty')}
              description={t('inventory.items.emptyDescription')}
            />
          }
        />
      )}
    </div>
  );
}

// ── Movements ─────────────────────────────────────────────────────────────

const MOVEMENT_VARIANT: Record<
  StockMovementDto['type'],
  'success' | 'info' | 'warning' | 'secondary' | 'outline'
> = {
  OPENING: 'secondary',
  RECEIPT: 'success',
  CONSUMPTION: 'info',
  ADJUSTMENT: 'warning',
  TRANSFER_IN: 'outline',
  TRANSFER_OUT: 'outline',
};

function MovementsTab() {
  const { t } = useTranslation();
  const f = useFormatters();
  const fmt = useInventoryFormat();
  const [branchId, setBranchId] = React.useState<string | null>(null);
  const [type, setType] = React.useState(ALL);
  const [item, setItem] = React.useState<ItemRef | null>(null);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [branchId, type, item, from, to]);

  const filters = {
    branchId: branchId ?? undefined,
    type: type === ALL ? undefined : type,
    itemId: item?.id,
    from: from || undefined,
    to: to || undefined,
  };
  const query = useQuery({
    queryKey: [...invKeys.movements, filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<StockMovementDto>>('/inventory/movements', {
        signal,
        query: { ...filters, page, pageSize: 50 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<StockMovementDto, unknown>[]>(
    () => [
      {
        id: 'date',
        header: t('inventory.movements.date'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular text-xs">
            {f.dateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'item',
        header: t('inventory.fields.item'),
        cell: ({ row: { original: m } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{m.item.name}</div>
            <div className="text-muted-foreground text-xs">{m.branch.name}</div>
          </div>
        ),
      },
      {
        id: 'type',
        header: t('inventory.movements.type'),
        cell: ({ row }) => (
          <Badge variant={MOVEMENT_VARIANT[row.original.type]}>
            {t(`inventory.movementType.${row.original.type}`)}
          </Badge>
        ),
      },
      {
        id: 'quantity',
        header: () => <div className="text-right">{t('inventory.fields.quantity')}</div>,
        cell: ({ row: { original: m } }) => (
          <div
            className={cn(
              'tabular text-right font-medium',
              Number(m.quantity) < 0 ? 'text-destructive' : 'text-success',
            )}
          >
            {fmt.signedQty(m.quantity, m.item.unit)}
          </div>
        ),
      },
      {
        id: 'unitCost',
        header: () => <div className="text-right">{t('inventory.fields.unitCost')}</div>,
        cell: ({ row }) => (
          <div className="tabular text-muted-foreground text-right">
            {fmt.unitCost(row.original.unitCost)}
          </div>
        ),
      },
      {
        id: 'value',
        header: () => <div className="text-right">{t('inventory.movements.value')}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right">{f.money(row.original.totalCost, 'TZS')}</div>
        ),
      },
      {
        id: 'balance',
        header: () => <div className="text-right">{t('inventory.movements.balance')}</div>,
        cell: ({ row: { original: m } }) => (
          <div className="tabular text-right">{fmt.qtyUnit(m.balanceAfter, m.item.unit)}</div>
        ),
      },
      {
        id: 'reference',
        header: t('inventory.movements.reference'),
        cell: ({ row: { original: m } }) => <MovementReference movement={m} />,
      },
    ],
    [t, f, fmt],
  );

  const filtersActive = Boolean(branchId || type !== ALL || item || from || to);
  const clear = () => {
    setBranchId(null);
    setType(ALL);
    setItem(null);
    setFrom('');
    setTo('');
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="mv-item" className="text-muted-foreground text-xs">
            {t('inventory.fields.item')}
          </Label>
          <ItemCombobox
            value={item}
            onChange={setItem}
            clearable
            placeholder={t('inventory.anyItem')}
            control={{ id: 'mv-item', 'aria-invalid': undefined, 'aria-describedby': undefined }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mv-branch" className="text-muted-foreground text-xs">
            {t('inventory.fields.branch')}
          </Label>
          <BranchSelect
            value={branchId}
            onChange={setBranchId}
            allLabel={t('inventory.allBranches')}
            className="lg:w-44"
            control={{ id: 'mv-branch', 'aria-invalid': undefined, 'aria-describedby': undefined }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mv-type" className="text-muted-foreground text-xs">
            {t('inventory.movements.type')}
          </Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id="mv-type" className="lg:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('inventory.movements.anyType')}</SelectItem>
              {STOCK_MOVEMENT_TYPES.map((m) => (
                <SelectItem key={m} value={m}>
                  {t(`inventory.movementType.${m}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mv-from" className="text-muted-foreground text-xs">
            {t('inventory.from')}
          </Label>
          <Input
            id="mv-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mv-to" className="text-muted-foreground text-xs">
            {t('inventory.to')}
          </Label>
          <Input
            id="mv-to"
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
          getRowId={(m) => m.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          empty={
            <EmptyState
              icon={HistoryIcon}
              title={
                filtersActive ? t('inventory.movements.noMatches') : t('inventory.movements.empty')
              }
              description={
                filtersActive
                  ? t('common.tryDifferentFilters')
                  : t('inventory.movements.emptyDescription')
              }
            />
          }
        />
      )}
      <p className="text-muted-foreground text-xs">{t('inventory.movements.ledgerNote')}</p>
    </div>
  );
}

function MovementReference({ movement: m }: { movement: StockMovementDto }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const parts: React.ReactNode[] = [];
  if (m.batch)
    parts.push(
      can('production.view') ? (
        <Link key="batch" to={`/production/batches/${m.batch.id}`} className="hover:underline">
          {m.batch.batchNumber}
        </Link>
      ) : (
        <span key="batch">{m.batch.batchNumber}</span>
      ),
    );
  if (m.goodsReceipt)
    parts.push(
      m.purchaseOrderId && can('purchase_orders.view') ? (
        <Link key="grn" to={`/purchase-orders/${m.purchaseOrderId}`} className="hover:underline">
          {m.goodsReceipt.receiptNumber}
        </Link>
      ) : (
        <span key="grn">{m.goodsReceipt.receiptNumber}</span>
      ),
    );
  if (m.transferRef)
    parts.push(
      <span key="trf" className="font-mono">
        {m.transferRef}
      </span>,
    );
  return (
    <div className="min-w-0 max-w-56 text-xs">
      {parts.length > 0 && <div className="flex flex-wrap gap-x-2 font-medium">{parts}</div>}
      {m.reason && (
        <div className="text-muted-foreground truncate" title={m.reason}>
          {m.reason}
        </div>
      )}
      {m.createdBy && (
        <div className="text-muted-foreground">
          {t('inventory.movements.by', { name: m.createdBy.name })}
        </div>
      )}
    </div>
  );
}
