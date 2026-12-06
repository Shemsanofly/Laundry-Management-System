import {
  INVOICE_STATUSES,
  type CustomerSummaryDto,
  type InvoiceSummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { DownloadIcon, FileTextIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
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
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth-context';
import { InvoiceStatusBadge } from '@/features/ops/badges';
import { opsKeys } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { InvoiceCreateDialog } from './invoice-create-dialog';
import { dateOnlyAsInstant } from './money';

const ALL = '__all';

export function InvoicesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  // Filters start from the URL so dashboard and customer links open a filtered list.
  const [status, setStatus] = React.useState(() => {
    const s = params.get('status');
    return s && (INVOICE_STATUSES as readonly string[]).includes(s) ? s : ALL;
  });
  const [overdue, setOverdue] = React.useState(() => params.get('overdue') === 'true');
  const [customer, setCustomer] = React.useState<CustomerRef | null>(() => {
    const id = params.get('customerId');
    return id ? { id, code: '', name: '', currency: '' } : null;
  });
  // A customer taken from the URL has only its id: fetch its name for the picker.
  const customerLabel = useQuery({
    queryKey: [...opsKeys.customers, customer?.id, 'label'],
    queryFn: () => api<CustomerSummaryDto>(`/customers/${customer?.id}`),
    enabled: Boolean(customer && !customer.name) && can('customers.view'),
  });
  React.useEffect(() => {
    const c = customerLabel.data;
    if (c)
      setCustomer((cur) =>
        cur?.id === c.id ? { ...cur, code: c.code, name: c.name, currency: c.currency } : cur,
      );
  }, [customerLabel.data]);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [createOpen, setCreateOpen] = React.useState(false);

  React.useEffect(() => setPage(1), [debounced, status, overdue, customer, from, to]);

  const filters = {
    search: debounced || undefined,
    status: status === ALL ? undefined : status,
    overdue: overdue ? 'true' : undefined,
    customerId: customer?.id,
    from: from || undefined,
    to: to || undefined,
  };
  const query = useQuery({
    queryKey: [...opsKeys.invoices, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<InvoiceSummaryDto>>('/invoices', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });
  React.useEffect(() => {
    const row = query.data?.data[0];
    if (row && customer && !customer.name && row.customer.id === customer.id)
      setCustomer({
        id: row.customer.id,
        code: row.customer.code,
        name: row.customer.name,
        currency: row.currency,
      });
  }, [query.data, customer]);
  const exportCsv = useMutation({
    mutationFn: () => download('/invoices/export', filters, 'invoices-export.csv'),
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<InvoiceSummaryDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('invoices.fields.number'),
        cell: ({ row: { original: i } }) =>
          i.invoiceNumber ? (
            <span className="font-medium">{i.invoiceNumber}</span>
          ) : (
            <Badge variant="secondary">{t('invoices.draft')}</Badge>
          ),
      },
      {
        id: 'customer',
        header: t('invoices.fields.customer'),
        cell: ({ row: { original: i } }) => (
          <div className="min-w-0">
            <div className="truncate">{i.customer.name}</div>
            <div className="text-muted-foreground text-xs">
              {i.customer.code} · {i.branch.code}
            </div>
          </div>
        ),
      },
      {
        id: 'issueDate',
        header: t('invoices.fields.issueDate'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.date(dateOnlyAsInstant(row.original.issueDate))}
          </span>
        ),
      },
      {
        id: 'dueDate',
        header: t('invoices.fields.dueDate'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.date(dateOnlyAsInstant(row.original.dueDate))}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('invoices.fields.status'),
        cell: ({ row: { original: i } }) => (
          <InvoiceStatusBadge status={i.status} overdue={i.isOverdue} />
        ),
      },
      {
        id: 'total',
        header: () => <div className="text-right">{t('invoices.fields.total')}</div>,
        cell: ({ row: { original: i } }) => (
          <div className="tabular text-right">{f.money(i.total, i.currency)}</div>
        ),
      },
      {
        id: 'balance',
        header: () => <div className="text-right">{t('invoices.fields.balance')}</div>,
        cell: ({ row: { original: i } }) => (
          <div className="tabular text-right font-medium">
            {i.status === 'VOID' || i.status === 'DRAFT' ? '—' : f.money(i.balance, i.currency)}
          </div>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive =
    Boolean(debounced) || status !== ALL || overdue || Boolean(customer) || Boolean(from || to);
  const clear = () => {
    setSearch('');
    setStatus(ALL);
    setOverdue(false);
    setCustomer(null);
    setFrom('');
    setTo('');
  };

  return (
    <>
      <PageHeader
        title={t('invoices.title')}
        description={t('invoices.description')}
        actions={
          <>
            {can('invoices.export') && (
              <Button
                variant="outline"
                loading={exportCsv.isPending}
                onClick={() => exportCsv.mutate()}
              >
                <DownloadIcon /> {t('invoices.export')}
              </Button>
            )}
            {can('invoices.create') && (
              <Button onClick={() => setCreateOpen(true)}>
                <PlusIcon /> {t('invoices.create')}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="inv-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="inv-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('invoices.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="grid gap-1.5 lg:w-60">
          <Label htmlFor="inv-filter-customer" className="text-muted-foreground text-xs">
            {t('invoices.fields.customer')}
          </Label>
          <CustomerPicker
            id="inv-filter-customer"
            value={customer}
            onChange={setCustomer}
            placeholder={t('invoices.anyCustomer')}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="inv-filter-status" className="text-muted-foreground text-xs">
            {t('invoices.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus} disabled={overdue}>
            <SelectTrigger id="inv-filter-status" className="lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('invoices.anyStatus')}</SelectItem>
              {INVOICE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`invoiceStatus.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="inv-filter-from" className="text-muted-foreground text-xs">
            {t('invoices.issuedFrom')}
          </Label>
          <Input
            id="inv-filter-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="inv-filter-to" className="text-muted-foreground text-xs">
            {t('invoices.issuedTo')}
          </Label>
          <Input
            id="inv-filter-to"
            type="date"
            className="lg:w-40"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch id="inv-filter-overdue" checked={overdue} onCheckedChange={setOverdue} />
          <Label htmlFor="inv-filter-overdue">{t('invoices.overdueOnly')}</Label>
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
          getRowId={(i) => i.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(i) => void navigate(`/invoices/${i.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('invoices.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={FileTextIcon}
                title={t('invoices.empty')}
                description={t('invoices.emptyDescription')}
              />
            )
          }
        />
      )}

      {can('invoices.create') && (
        <InvoiceCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
      )}
    </>
  );
}
