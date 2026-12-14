import { PAYMENT_REQUEST_STATUSES, type PaymentRequestDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { InfoIcon, SearchIcon, SmartphoneIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { FeatureLocked } from '@/components/common/feature-locked';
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
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { PaymentRequestStatusBadge } from './components';
import { displayPhone, failureText } from './format';
import {
  isOpenRequest,
  paymentCollectionKeys,
  POLL_MS,
  usePaymentCollectionStatus,
} from './queries';

const ALL = '__all';

export function PaymentRequestsPage() {
  const { t } = useTranslation();
  const status = usePaymentCollectionStatus();

  if (status.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (status.isError) {
    return (
      <ErrorState
        error={status.error}
        onRetry={() => void status.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  }
  if (!status.data.planIncludes) {
    return (
      <>
        <PageHeader title={t('paymentRequests.title')} />
        <FeatureLocked feature="mobileMoneyPayments" />
      </>
    );
  }
  return <RequestsList available={status.data.available} />;
}

function RequestsList({ available }: { available: boolean }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [statusFilter, setStatusFilter] = React.useState(ALL);
  const [page, setPage] = React.useState(1);

  React.useEffect(() => setPage(1), [debounced, statusFilter]);

  const filters = {
    search: debounced || undefined,
    status: statusFilter === ALL ? undefined : statusFilter,
  };
  const query = useQuery({
    queryKey: [...paymentCollectionKeys.requests, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<PaymentRequestDto>>('/payment-collection/requests', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
    // Follow requests still waiting for the customer.
    refetchInterval: (q) =>
      q.state.data?.data.some((r) => isOpenRequest(r.status)) ? POLL_MS * 2 : false,
  });

  const columns = React.useMemo<ColumnDef<PaymentRequestDto, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        header: t('paymentRequests.fields.createdAt'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.dateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'invoice',
        header: t('paymentRequests.fields.invoice'),
        cell: ({ row: { original: r } }) => (
          <span className="font-medium">{r.invoice.invoiceNumber ?? '—'}</span>
        ),
      },
      {
        id: 'customer',
        header: t('paymentRequests.fields.customer'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="truncate">{r.customer.name}</div>
            <div className="text-muted-foreground text-xs">{displayPhone(r.msisdn)}</div>
          </div>
        ),
      },
      {
        id: 'provider',
        header: t('paymentRequests.fields.provider'),
        cell: ({ row: { original: r } }) => (
          <div>
            <div>{r.providerName}</div>
            <div className="text-muted-foreground text-xs">{t(`mobileWallet.${r.wallet}`)}</div>
          </div>
        ),
      },
      {
        id: 'amount',
        header: () => <div className="text-right">{t('paymentRequests.fields.amount')}</div>,
        cell: ({ row: { original: r } }) => (
          <div className="tabular text-right font-medium">{f.money(r.amount, r.currency)}</div>
        ),
      },
      {
        id: 'status',
        header: t('paymentRequests.fields.status'),
        cell: ({ row: { original: r } }) => {
          const failure = failureText(t, r);
          return (
            <div className="grid gap-1">
              <PaymentRequestStatusBadge status={r.status} />
              {failure && (
                <span className="text-muted-foreground max-w-52 truncate text-xs" title={failure}>
                  {failure}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'receipt',
        header: t('paymentRequests.fields.receipt'),
        cell: ({ row: { original: r } }) =>
          r.payment ? (
            <Link
              to={`/payments?payment=${r.payment.id}`}
              className="text-primary font-medium hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {r.payment.receiptNumber}
            </Link>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(debounced) || statusFilter !== ALL;
  const clear = () => {
    setSearch('');
    setStatusFilter(ALL);
  };

  return (
    <>
      <PageHeader
        title={t('paymentRequests.title')}
        description={t('paymentRequests.description')}
      />

      {!available && (
        <div className="bg-muted/50 text-muted-foreground mb-4 flex gap-2 rounded-xl border p-4 text-sm">
          <InfoIcon className="mt-0.5 size-4 shrink-0" />
          <p>{t('paymentRequests.unavailableNotice')}</p>
        </div>
      )}

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="relative sm:w-64">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('paymentRequests.searchPlaceholder')}
            aria-label={t('common.search')}
            className="pl-8"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="pr-filter-status" className="text-muted-foreground text-xs">
            {t('paymentRequests.fields.status')}
          </Label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger id="pr-filter-status" className="sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('paymentRequests.anyStatus')}</SelectItem>
              {PAYMENT_REQUEST_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`paymentRequestStatus.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
          getRowId={(r) => r.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={
            can('invoices.view') ? (r) => void navigate(`/invoices/${r.invoice.id}`) : undefined
          }
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('paymentRequests.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={SmartphoneIcon}
                title={t('paymentRequests.empty')}
                description={t('paymentRequests.emptyDescription')}
              />
            )
          }
        />
      )}
    </>
  );
}
