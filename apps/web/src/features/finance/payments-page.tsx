import { PAYMENT_METHODS, type PaymentDto } from '@linenflow/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { DownloadIcon, PlusIcon, ReceiptIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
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
import { opsKeys } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { dayBound, minor } from './money';
import { RecordPaymentDialog } from './payment-dialog';
import { PaymentSheet, PaymentStatusBadge } from './payment-sheet';

const ALL = '__all';

export function PaymentsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [method, setMethod] = React.useState(ALL);
  const [status, setStatus] = React.useState(ALL);
  const [customer, setCustomer] = React.useState<CustomerRef | null>(null);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [recordOpen, setRecordOpen] = React.useState(false);
  const openPaymentId = params.get('payment');

  React.useEffect(() => setPage(1), [debounced, method, status, customer, from, to]);

  const filters = {
    search: debounced || undefined,
    method: method === ALL ? undefined : method,
    status: status === ALL ? undefined : status,
    customerId: customer?.id,
    from: dayBound(from, false),
    to: dayBound(to, true),
  };
  const query = useQuery({
    queryKey: [...opsKeys.payments, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<PaymentDto>>('/payments', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });
  const exportCsv = useMutation({
    mutationFn: () => download('/payments/export', filters, 'payments-export.csv'),
    onError: (err) => showApiError(err),
  });

  const openPayment = (id: string) => setParams((p) => (p.set('payment', id), p));

  const columns = React.useMemo<ColumnDef<PaymentDto, unknown>[]>(
    () => [
      {
        id: 'receipt',
        header: t('payments.fields.receipt'),
        cell: ({ row: { original: p } }) => <span className="font-medium">{p.receiptNumber}</span>,
      },
      {
        id: 'receivedAt',
        header: t('payments.fields.receivedAt'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.dateTime(row.original.receivedAt)}
          </span>
        ),
      },
      {
        id: 'customer',
        header: t('payments.fields.customer'),
        cell: ({ row: { original: p } }) => (
          <div className="min-w-0">
            <div className="truncate">{p.customer.name}</div>
            <div className="text-muted-foreground text-xs">{p.customer.code}</div>
          </div>
        ),
      },
      {
        id: 'method',
        header: t('payments.fields.method'),
        cell: ({ row: { original: p } }) => (
          <div>
            <div>{t(`paymentMethod.${p.method}`)}</div>
            {p.reference && (
              <div className="text-muted-foreground max-w-40 truncate text-xs">{p.reference}</div>
            )}
          </div>
        ),
      },
      {
        id: 'amount',
        header: () => <div className="text-right">{t('payments.fields.amount')}</div>,
        cell: ({ row: { original: p } }) => (
          <div className="tabular text-right font-medium">{f.money(p.amount, p.currency)}</div>
        ),
      },
      {
        id: 'unapplied',
        header: () => <div className="text-right">{t('payments.fields.unapplied')}</div>,
        cell: ({ row: { original: p } }) => (
          <div className="tabular text-muted-foreground text-right">
            {p.status === 'RECORDED' && minor(p.unapplied) > 0
              ? f.money(p.unapplied, p.currency)
              : '—'}
          </div>
        ),
      },
      {
        id: 'status',
        header: t('payments.fields.status'),
        cell: ({ row }) => <PaymentStatusBadge status={row.original.status} />,
      },
    ],
    [t, f],
  );

  const filtersActive =
    Boolean(debounced) ||
    method !== ALL ||
    status !== ALL ||
    Boolean(customer) ||
    Boolean(from || to);
  const clear = () => {
    setSearch('');
    setMethod(ALL);
    setStatus(ALL);
    setCustomer(null);
    setFrom('');
    setTo('');
  };

  return (
    <>
      <PageHeader
        title={t('payments.title')}
        description={t('payments.description')}
        actions={
          <>
            {can('payments.export') && (
              <Button
                variant="outline"
                loading={exportCsv.isPending}
                onClick={() => exportCsv.mutate()}
              >
                <DownloadIcon /> {t('payments.export')}
              </Button>
            )}
            {can('payments.create') && (
              <Button onClick={() => setRecordOpen(true)}>
                <PlusIcon /> {t('payments.record')}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="relative sm:w-64">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('payments.searchPlaceholder')}
            aria-label={t('common.search')}
            className="pl-8"
          />
        </div>
        <div className="grid gap-1.5 sm:w-64">
          <Label htmlFor="pay-filter-customer" className="text-muted-foreground text-xs">
            {t('payments.fields.customer')}
          </Label>
          <CustomerPicker
            id="pay-filter-customer"
            value={customer}
            onChange={setCustomer}
            placeholder={t('payments.anyCustomer')}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-filter-method" className="text-muted-foreground text-xs">
            {t('payments.fields.method')}
          </Label>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger id="pay-filter-method" className="sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('payments.anyMethod')}</SelectItem>
              {PAYMENT_METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {t(`paymentMethod.${m}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-filter-status" className="text-muted-foreground text-xs">
            {t('payments.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="pay-filter-status" className="sm:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('payments.anyStatus')}</SelectItem>
              <SelectItem value="RECORDED">{t('paymentStatus.RECORDED')}</SelectItem>
              <SelectItem value="VOID">{t('paymentStatus.VOID')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-filter-from" className="text-muted-foreground text-xs">
            {t('payments.receivedFrom')}
          </Label>
          <Input
            id="pay-filter-from"
            type="date"
            className="sm:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pay-filter-to" className="text-muted-foreground text-xs">
            {t('payments.receivedTo')}
          </Label>
          <Input
            id="pay-filter-to"
            type="date"
            className="sm:w-40"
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
          onRowClick={(p) => openPayment(p.id)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('payments.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={ReceiptIcon}
                title={t('payments.empty')}
                description={t('payments.emptyDescription')}
              />
            )
          }
        />
      )}

      {can('payments.create') && (
        <RecordPaymentDialog
          open={recordOpen}
          onOpenChange={setRecordOpen}
          onRecorded={(p) => openPayment(p.id)}
        />
      )}
      <PaymentSheet
        paymentId={openPaymentId}
        onClose={() =>
          setParams((p) => {
            p.delete('payment');
            return p;
          })
        }
      />
    </>
  );
}
