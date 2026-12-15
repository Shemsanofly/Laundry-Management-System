/** Credit notes: the list (with filters and CSV export) and one credit note's page. */
import {
  CREDIT_NOTE_STATUSES,
  type CreditNoteDetailDto,
  type CreditNoteSummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { BanIcon, DownloadIcon, FileMinusIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { CreditNoteStatusBadge } from '@/features/ops/badges';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { dateOnlyAsInstant, minor } from './money';
import { ReasonDialog } from './reason-dialog';

const ALL = '__all';

export function CreditNotesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [status, setStatus] = React.useState(ALL);
  const [customer, setCustomer] = React.useState<CustomerRef | null>(null);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced, status, customer, from, to]);

  const filters = {
    search: debounced || undefined,
    status: status === ALL ? undefined : status,
    customerId: customer?.id,
    from: from || undefined,
    to: to || undefined,
  };
  const query = useQuery({
    queryKey: [...opsKeys.creditNotes, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<CreditNoteSummaryDto>>('/credit-notes', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });
  const exportCsv = useMutation({
    mutationFn: () => download('/credit-notes/export', filters, 'credit-notes-export.csv'),
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<CreditNoteSummaryDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('creditNotes.fields.number'),
        cell: ({ row }) => <span className="font-medium">{row.original.creditNoteNumber}</span>,
      },
      {
        id: 'customer',
        header: t('invoices.fields.customer'),
        cell: ({ row: { original: c } }) => (
          <div className="min-w-0">
            <div className="truncate">{c.customer.name}</div>
            <div className="text-muted-foreground text-xs">
              {c.customer.code} · {c.branch.code}
            </div>
          </div>
        ),
      },
      {
        id: 'invoice',
        header: t('creditNotes.fields.invoice'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.invoice.invoiceNumber}</span>
        ),
      },
      {
        id: 'issueDate',
        header: t('creditNotes.fields.issueDate'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.date(dateOnlyAsInstant(row.original.issueDate))}
          </span>
        ),
      },
      {
        id: 'reason',
        header: t('creditNotes.fields.reason'),
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-xs whitespace-normal text-sm">
            {row.original.reason}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('invoices.fields.status'),
        cell: ({ row }) => <CreditNoteStatusBadge status={row.original.status} />,
      },
      {
        id: 'total',
        header: () => <div className="text-right">{t('creditNotes.totalCredit')}</div>,
        cell: ({ row: { original: c } }) => (
          <div
            className={`tabular text-right font-medium ${c.status === 'VOID' ? 'text-muted-foreground line-through' : ''}`}
          >
            {f.money(c.total, c.currency)}
          </div>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(debounced) || status !== ALL || Boolean(customer || from || to);
  const clear = () => {
    setSearch('');
    setStatus(ALL);
    setCustomer(null);
    setFrom('');
    setTo('');
  };

  return (
    <>
      <PageHeader
        title={t('creditNotes.title')}
        description={t('creditNotes.description')}
        actions={
          can('invoices.export') && (
            <Button
              variant="outline"
              loading={exportCsv.isPending}
              onClick={() => exportCsv.mutate()}
            >
              <DownloadIcon /> {t('creditNotes.export')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="cn-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="cn-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('creditNotes.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="grid gap-1.5 lg:w-60">
          <Label htmlFor="cn-filter-customer" className="text-muted-foreground text-xs">
            {t('invoices.fields.customer')}
          </Label>
          <CustomerPicker
            id="cn-filter-customer"
            value={customer}
            onChange={setCustomer}
            placeholder={t('invoices.anyCustomer')}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cn-filter-status" className="text-muted-foreground text-xs">
            {t('invoices.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="cn-filter-status" className="lg:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('invoices.anyStatus')}</SelectItem>
              {CREDIT_NOTE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`creditNoteStatus.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cn-filter-from" className="text-muted-foreground text-xs">
            {t('invoices.issuedFrom')}
          </Label>
          <Input
            id="cn-filter-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cn-filter-to" className="text-muted-foreground text-xs">
            {t('invoices.issuedTo')}
          </Label>
          <Input
            id="cn-filter-to"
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
          getRowId={(c) => c.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(c) => void navigate(`/credit-notes/${c.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('creditNotes.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={FileMinusIcon}
                title={t('creditNotes.empty')}
                description={t('creditNotes.emptyDescription')}
              />
            )
          }
        />
      )}
    </>
  );
}

export function CreditNoteDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [voidOpen, setVoidOpen] = React.useState(false);
  const query = useQuery({
    queryKey: opsKeys.creditNote(id),
    queryFn: () => api<CreditNoteDetailDto>(`/credit-notes/${id}`),
  });
  const cn = query.data;
  const pdf = useMutation({
    mutationFn: () =>
      download(
        `/credit-notes/${id}/pdf`,
        undefined,
        `${cn?.creditNoteNumber ?? 'credit-note'}.pdf`,
      ),
    onError: (err) => showApiError(err),
  });

  if (query.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-80" />
      </div>
    );
  }
  if (query.isError || !cn) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }
  const hasTax = minor(cn.taxTotal) > 0;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('creditNotes.titleNumber', { number: cn.creditNoteNumber })}
            <CreditNoteStatusBadge status={cn.status} />
          </span>
        }
        description={`${cn.customer.name} · ${cn.customer.code} · ${cn.branch.name}`}
        actions={
          <>
            <Button variant="outline" loading={pdf.isPending} onClick={() => pdf.mutate()}>
              <DownloadIcon /> {t('creditNotes.downloadPdf')}
            </Button>
            {cn.status === 'ISSUED' && can('invoices.approve') && (
              <Button
                variant="ghost"
                className="text-destructive"
                onClick={() => setVoidOpen(true)}
              >
                <BanIcon /> {t('creditNotes.void')}
              </Button>
            )}
          </>
        }
      />
      {cn.status === 'VOID' && (
        <div className="bg-destructive/5 border-destructive/30 mb-6 rounded-xl border p-4 text-sm">
          <p className="font-medium">
            {t('creditNotes.voidedOn', { date: f.dateTime(cn.voidedAt) })}
          </p>
          {cn.voidReason && <p className="text-muted-foreground mt-1">{cn.voidReason}</p>}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="grid gap-6">
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="text-sm">
                <p className="text-muted-foreground mb-1 text-xs uppercase tracking-wide">
                  {t('creditNotes.creditTo')}
                </p>
                <p className="font-medium">{cn.billingName ?? cn.customer.name}</p>
                {cn.billingAddress && (
                  <p className="text-muted-foreground whitespace-pre-line">{cn.billingAddress}</p>
                )}
                {cn.billingTin && (
                  <p className="text-muted-foreground">
                    {t('invoices.tin')}: {cn.billingTin}
                  </p>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:text-right">
                <dt className="text-muted-foreground sm:text-left">
                  {t('creditNotes.fields.number')}
                </dt>
                <dd className="font-medium">{cn.creditNoteNumber}</dd>
                <dt className="text-muted-foreground sm:text-left">
                  {t('creditNotes.fields.issueDate')}
                </dt>
                <dd className="tabular">{f.date(dateOnlyAsInstant(cn.issueDate))}</dd>
                <dt className="text-muted-foreground sm:text-left">
                  {t('creditNotes.fields.invoice')}
                </dt>
                <dd>
                  {can('invoices.view') ? (
                    <Link
                      to={`/invoices/${cn.invoice.id}`}
                      className="text-primary font-medium hover:underline"
                    >
                      {cn.invoice.invoiceNumber}
                    </Link>
                  ) : (
                    cn.invoice.invoiceNumber
                  )}
                </dd>
                <dt className="text-muted-foreground sm:text-left">{t('invoices.currency')}</dt>
                <dd>{cn.currency}</dd>
              </dl>
            </div>
            <div className="text-sm">
              <p className="text-muted-foreground mb-1 text-xs uppercase tracking-wide">
                {t('creditNotes.fields.reason')}
              </p>
              <p className="whitespace-pre-line">{cn.reason}</p>
            </div>
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t('invoices.lines.description')}</TableHead>
                    <TableHead className="text-right">{t('invoices.lines.quantity')}</TableHead>
                    <TableHead className="text-right">{t('invoices.lines.unitPrice')}</TableHead>
                    <TableHead className="text-right">{t('invoices.lines.amount')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cn.lines.map((l) => (
                    <TableRow key={l.id} className="hover:bg-transparent">
                      <TableCell className="whitespace-normal">{l.description}</TableCell>
                      <TableCell className="tabular text-right">
                        {f.number(Number(l.quantity))}{' '}
                        <span className="text-muted-foreground text-xs">
                          {l.unit === 'kg' ? t('invoices.unitKg') : t('invoices.unitPcs')}
                        </span>
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(l.unitPrice, cn.currency)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(l.amount, cn.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{t('invoices.subtotal')}</dt>
              <dd className="tabular text-right">{f.money(cn.subtotal, cn.currency)}</dd>
              {hasTax && (
                <>
                  <dt className="text-muted-foreground">
                    {t('invoices.vat', { rate: Number(cn.vatRatePct) })}
                  </dt>
                  <dd className="tabular text-right">{f.money(cn.taxTotal, cn.currency)}</dd>
                </>
              )}
              <dt className="font-semibold">{t('creditNotes.totalCredit')}</dt>
              <dd className="tabular text-right font-semibold">{f.money(cn.total, cn.currency)}</dd>
            </dl>
            <p className="text-muted-foreground text-xs">{t('invoices.fiscalDisclaimer')}</p>
          </CardContent>
        </Card>
        <Card className="content-start">
          <CardHeader>
            <CardTitle>{t('creditNotes.history')}</CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground grid gap-1 text-sm">
            <p>
              {t('creditNotes.issuedBy', {
                name: cn.issuedBy ?? t('common.unknown'),
                date: f.dateTime(cn.issuedAt),
              })}
            </p>
            {cn.voidedAt && <p>{t('creditNotes.voidedOn', { date: f.dateTime(cn.voidedAt) })}</p>}
          </CardContent>
        </Card>
      </div>
      <ReasonDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={t('creditNotes.voidTitle', { number: cn.creditNoteNumber })}
        description={t('creditNotes.voidDescription', {
          invoice: cn.invoice.invoiceNumber ?? '',
        })}
        confirmLabel={t('creditNotes.void')}
        onConfirm={async (reason) => {
          await api(`/credit-notes/${id}/void`, { method: 'POST', body: { reason } });
          invalidateOperations(qc);
          toast.success(t('creditNotes.voided'));
        }}
      />
    </>
  );
}
