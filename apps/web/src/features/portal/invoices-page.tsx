import type { InvoiceStatus } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ReceiptIcon, WalletIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FilterTabs, FilterTabsList, FilterTabsTrigger } from '@/components/ui/tabs';
import { CreditNoteStatusBadge, InvoiceStatusBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { PdfButton } from './portal-ui';
import { portalKeys } from './queries';
import type {
  PortalBalanceDto,
  PortalCreditNoteDto,
  PortalInvoiceDto,
  PortalPaymentDto,
} from './types';

const VIEWS = ['open', 'paid', 'all'] as const;
type View = (typeof VIEWS)[number];

function BalanceCard() {
  const { t } = useTranslation();
  const f = useFormatters();
  const balance = useQuery({
    queryKey: portalKeys.balance,
    queryFn: () => api<PortalBalanceDto>('/portal/balance'),
  });
  if (balance.isError)
    return <ErrorState error={balance.error} onRetry={() => void balance.refetch()} />;
  const b = balance.data;
  if (!b) return <Skeleton className="h-36 w-full rounded-xl" />;
  const aging: { key: keyof PortalBalanceDto['aging']; label: string }[] = [
    { key: 'current', label: t('portal.balance.aging.current') },
    { key: 'days1to30', label: t('portal.balance.aging.days1to30') },
    { key: 'days31to60', label: t('portal.balance.aging.days31to60') },
    { key: 'days61to90', label: t('portal.balance.aging.days61to90') },
    { key: 'over90', label: t('portal.balance.aging.over90') },
  ];
  return (
    <Card>
      <CardContent className="grid gap-5 p-5 lg:grid-cols-[1fr_2fr]">
        <div>
          <p className="text-muted-foreground text-sm">{t('portal.balance.outstanding')}</p>
          <p className="tabular text-3xl font-semibold">{f.money(b.outstanding, b.currency)}</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {t('portal.balance.openInvoices', { count: b.openInvoices })}
          </p>
          {Number(b.overdue) > 0 && (
            <p className="text-destructive mt-1 text-sm font-medium">
              {t('portal.balance.overdueAmount', { amount: f.money(b.overdue, b.currency) })}
            </p>
          )}
          {Number(b.unapplied) > 0 && (
            <p className="text-muted-foreground mt-1 text-sm">
              {t('portal.balance.unapplied', { amount: f.money(b.unapplied, b.currency) })}
            </p>
          )}
        </div>
        <div>
          <p className="text-muted-foreground mb-2 text-sm">{t('portal.balance.agingTitle')}</p>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {aging.map((a) => (
              <div key={a.key} className="bg-muted/50 rounded-lg p-2.5">
                <dt className="text-muted-foreground text-xs">{a.label}</dt>
                <dd className="tabular mt-0.5 text-sm font-medium">
                  {f.money(b.aging[a.key], b.currency)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </CardContent>
    </Card>
  );
}

function PaymentsCard() {
  const { t } = useTranslation();
  const f = useFormatters();
  const [page, setPage] = React.useState(1);
  const payments = useQuery({
    queryKey: [...portalKeys.payments, { page }],
    queryFn: ({ signal }) =>
      api<Paginated<PortalPaymentDto>>('/portal/payments', {
        signal,
        query: { page, pageSize: 10 },
      }),
    placeholderData: (prev) => prev,
  });
  const columns = React.useMemo<ColumnDef<PortalPaymentDto, unknown>[]>(
    () => [
      {
        id: 'receipt',
        header: t('portal.payments.receipt'),
        cell: ({ row: { original: p } }) => (
          <div>
            <div className="tabular font-medium">{p.receiptNumber}</div>
            {p.reference && <div className="text-muted-foreground text-xs">{p.reference}</div>}
          </div>
        ),
      },
      {
        id: 'date',
        header: t('portal.payments.date'),
        cell: ({ row }) => <span className="tabular">{f.date(row.original.receivedAt)}</span>,
      },
      {
        id: 'method',
        header: t('portal.payments.method'),
        cell: ({ row }) => t(`paymentMethod.${row.original.method}`),
      },
      {
        id: 'amount',
        header: () => <span className="block text-right">{t('portal.payments.amount')}</span>,
        cell: ({ row: { original: p } }) => (
          <span
            className={`tabular block text-right ${p.status === 'VOID' ? 'text-muted-foreground line-through' : ''}`}
          >
            {f.money(p.amount, p.currency)}
          </span>
        ),
      },
    ],
    [t, f],
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('portal.payments.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {payments.isError ? (
          <ErrorState error={payments.error} onRetry={() => void payments.refetch()} />
        ) : (
          <DataTable
            columns={columns}
            data={payments.data?.data}
            getRowId={(p) => p.id}
            loading={payments.isFetching}
            meta={payments.data?.meta}
            onPageChange={setPage}
            empty={<EmptyState icon={WalletIcon} title={t('portal.payments.empty')} />}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** Credit notes against the customer's invoices; shown only once there is one. */
function CreditNotesCard() {
  const { t } = useTranslation();
  const f = useFormatters();
  const [page, setPage] = React.useState(1);
  const notes = useQuery({
    queryKey: [...portalKeys.creditNotes, { page }],
    queryFn: ({ signal }) =>
      api<Paginated<PortalCreditNoteDto>>('/portal/credit-notes', {
        signal,
        query: { page, pageSize: 10 },
      }),
    placeholderData: (prev) => prev,
  });
  const columns = React.useMemo<ColumnDef<PortalCreditNoteDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('portal.creditNotes.number'),
        cell: ({ row: { original: c } }) => (
          <div>
            <div className="tabular font-medium">{c.creditNoteNumber}</div>
            <div className="text-muted-foreground text-xs">
              {t('portal.creditNotes.against', { invoice: c.invoiceNumber ?? '' })}
            </div>
          </div>
        ),
      },
      {
        id: 'date',
        header: t('portal.creditNotes.date'),
        cell: ({ row }) => <span className="tabular">{f.date(row.original.issueDate)}</span>,
      },
      {
        id: 'reason',
        header: t('portal.creditNotes.reason'),
        cell: ({ row: { original: c } }) => (
          <div className="flex max-w-sm flex-wrap items-center gap-1.5 whitespace-normal">
            <span>{c.reason}</span>
            {c.status === 'VOID' && <CreditNoteStatusBadge status="VOID" />}
          </div>
        ),
      },
      {
        id: 'amount',
        header: () => <span className="block text-right">{t('portal.creditNotes.amount')}</span>,
        cell: ({ row: { original: c } }) => (
          <span
            className={`tabular block text-right ${c.status === 'VOID' ? 'text-muted-foreground line-through' : ''}`}
          >
            {f.money(c.total, c.currency)}
          </span>
        ),
      },
      {
        id: 'pdf',
        header: () => <span className="sr-only">{t('portal.common.downloadPdf')}</span>,
        cell: ({ row: { original: c } }) => (
          <PdfButton
            path={`/portal/credit-notes/${c.id}/pdf`}
            fallbackName={`${c.creditNoteNumber}.pdf`}
            variant="ghost"
          />
        ),
      },
    ],
    [t, f],
  );
  if (notes.isError) return <ErrorState error={notes.error} onRetry={() => void notes.refetch()} />;
  if (!notes.data?.meta.total) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('portal.creditNotes.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          data={notes.data.data}
          getRowId={(c) => c.id}
          loading={notes.isFetching}
          meta={notes.data.meta}
          onPageChange={setPage}
        />
      </CardContent>
    </Card>
  );
}

export function PortalInvoicesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const [view, setView] = React.useState<View>('open');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [view]);
  const query = useQuery({
    queryKey: [...portalKeys.invoices, { view, page }],
    queryFn: ({ signal }) =>
      api<Paginated<PortalInvoiceDto>>('/portal/invoices', {
        signal,
        query: { status: view === 'all' ? undefined : view, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<PortalInvoiceDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('portal.invoices.number'),
        cell: ({ row: { original: i } }) => (
          <span className="tabular font-medium">{i.invoiceNumber}</span>
        ),
      },
      {
        id: 'dates',
        header: t('portal.invoices.dates'),
        cell: ({ row: { original: i } }) => (
          <div className="tabular text-xs">
            <div>{i.issueDate ? f.date(i.issueDate) : '—'}</div>
            <div className={i.isOverdue ? 'text-destructive' : 'text-muted-foreground'}>
              {i.dueDate ? t('portal.invoices.due', { date: f.date(i.dueDate) }) : null}
            </div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('portal.invoices.status'),
        cell: ({ row: { original: i } }) => (
          <InvoiceStatusBadge status={i.status as InvoiceStatus} overdue={i.isOverdue} />
        ),
      },
      {
        id: 'total',
        header: () => <span className="block text-right">{t('portal.invoices.total')}</span>,
        cell: ({ row: { original: i } }) => (
          <span className="tabular block text-right">{f.money(i.total, i.currency)}</span>
        ),
      },
      {
        id: 'balance',
        header: () => <span className="block text-right">{t('portal.invoices.balance')}</span>,
        cell: ({ row: { original: i } }) => (
          <span className="tabular block text-right font-medium">
            {f.money(i.balance, i.currency)}
          </span>
        ),
      },
      {
        id: 'pdf',
        header: () => <span className="sr-only">{t('portal.common.downloadPdf')}</span>,
        cell: ({ row: { original: i } }) => (
          <PdfButton
            path={`/portal/invoices/${i.id}/pdf`}
            fallbackName={`${i.invoiceNumber ?? 'invoice'}.pdf`}
            variant="ghost"
          />
        ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <PageHeader
        title={t('portal.invoices.title')}
        description={t('portal.invoices.description')}
      />
      <div className="grid gap-6">
        <BalanceCard />
        <section>
          <FilterTabs value={view} onValueChange={(v) => setView(v as View)}>
            <FilterTabsList className="mb-3">
              {VIEWS.map((v) => (
                <FilterTabsTrigger key={v} value={v}>
                  {t(`portal.invoices.views.${v}`)}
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
              getRowId={(i) => i.id}
              loading={query.isFetching}
              meta={query.data?.meta}
              onPageChange={setPage}
              empty={
                <EmptyState
                  icon={ReceiptIcon}
                  title={
                    view === 'open' ? t('portal.invoices.emptyOpen') : t('portal.invoices.empty')
                  }
                />
              }
            />
          )}
        </section>
        <PaymentsCard />
        <CreditNotesCard />
      </div>
    </>
  );
}
