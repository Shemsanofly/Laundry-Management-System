/** Quotations: the list (with filters and CSV export) and one quotation's page. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  QUOTATION_FILTERS,
  quotationAcceptSchema,
  type QuotationDetailDto,
  type QuotationSummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  BanIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileSignatureIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  TagsIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { QuotationStatusBadge } from '@/features/ops/badges';
import { opsKeys } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { dateOnlyAsInstant, minor } from './money';
import { ReasonDialog } from './reason-dialog';

const ALL = '__all';

export function QuotationsPage() {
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
    queryKey: [...opsKeys.quotations, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<QuotationSummaryDto>>('/quotations', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });
  const exportCsv = useMutation({
    mutationFn: () => download('/quotations/export', filters, 'quotations-export.csv'),
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<QuotationSummaryDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('quotations.fields.number'),
        cell: ({ row }) =>
          row.original.quotationNumber ? (
            <span className="font-medium">{row.original.quotationNumber}</span>
          ) : (
            <span className="text-muted-foreground italic">{t('quotations.notSent')}</span>
          ),
      },
      {
        id: 'customer',
        header: t('invoices.fields.customer'),
        cell: ({ row: { original: q } }) => (
          <div className="min-w-0">
            <div className="truncate">{q.customer.name}</div>
            <div className="text-muted-foreground text-xs">{q.customer.code}</div>
          </div>
        ),
      },
      {
        id: 'title',
        header: t('quotations.fields.title'),
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-xs whitespace-normal text-sm">
            {row.original.title}
          </span>
        ),
      },
      {
        id: 'validUntil',
        header: t('quotations.fields.validUntil'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {f.date(dateOnlyAsInstant(row.original.validUntil))}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('invoices.fields.status'),
        cell: ({ row }) => (
          <QuotationStatusBadge status={row.original.status} expired={row.original.expired} />
        ),
      },
      {
        id: 'total',
        header: () => <div className="text-right">{t('quotations.fields.total')}</div>,
        cell: ({ row: { original: q } }) => (
          <div className="tabular text-right font-medium">{f.money(q.total, q.currency)}</div>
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
        title={t('quotations.title')}
        description={t('quotations.description')}
        actions={
          <>
            {can('quotations.export') && (
              <Button
                variant="outline"
                loading={exportCsv.isPending}
                onClick={() => exportCsv.mutate()}
              >
                <DownloadIcon /> {t('quotations.export')}
              </Button>
            )}
            {can('quotations.create') && (
              <Button asChild>
                <Link to="/quotations/new">
                  <PlusIcon /> {t('quotations.create')}
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="q-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="q-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('quotations.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="grid gap-1.5 lg:w-60">
          <Label htmlFor="q-filter-customer" className="text-muted-foreground text-xs">
            {t('invoices.fields.customer')}
          </Label>
          <CustomerPicker
            id="q-filter-customer"
            value={customer}
            onChange={setCustomer}
            placeholder={t('invoices.anyCustomer')}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="q-filter-status" className="text-muted-foreground text-xs">
            {t('invoices.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="q-filter-status" className="lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('invoices.anyStatus')}</SelectItem>
              {QUOTATION_FILTERS.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`quotationStatus.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="q-filter-from" className="text-muted-foreground text-xs">
            {t('quotations.createdFrom')}
          </Label>
          <Input
            id="q-filter-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="q-filter-to" className="text-muted-foreground text-xs">
            {t('quotations.createdTo')}
          </Label>
          <Input
            id="q-filter-to"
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
          getRowId={(q) => q.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(q) => void navigate(`/quotations/${q.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('quotations.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={FileSignatureIcon}
                title={t('quotations.empty')}
                description={t('quotations.emptyDescription')}
                action={
                  can('quotations.create') && (
                    <Button asChild size="sm">
                      <Link to="/quotations/new">
                        <PlusIcon /> {t('quotations.create')}
                      </Link>
                    </Button>
                  )
                }
              />
            )
          }
        />
      )}
    </>
  );
}

/** The lines and totals of a quotation, shared by the staff page. */
export function QuotationLinesTable({
  lines,
  currency,
}: {
  lines: {
    id?: string;
    description: string;
    quantity: string;
    unit: 'PIECE' | 'KG';
    unitPrice: string;
    amount: string;
  }[];
  currency: string;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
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
          {lines.map((l, i) => (
            <TableRow key={l.id ?? i} className="hover:bg-transparent">
              <TableCell className="whitespace-normal">{l.description}</TableCell>
              <TableCell className="tabular text-right">
                {f.number(Number(l.quantity))}{' '}
                <span className="text-muted-foreground text-xs">
                  {l.unit === 'KG' ? t('invoices.unitKg') : t('invoices.unitPcs')}
                </span>
              </TableCell>
              <TableCell className="tabular text-right">{f.money(l.unitPrice, currency)}</TableCell>
              <TableCell className="tabular text-right">{f.money(l.amount, currency)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function QuotationTotals({
  subtotal,
  vatRatePct,
  taxTotal,
  total,
  currency,
}: {
  subtotal: string;
  vatRatePct: string;
  taxTotal: string;
  total: string;
  currency: string;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
      <dt className="text-muted-foreground">{t('invoices.subtotal')}</dt>
      <dd className="tabular text-right">{f.money(subtotal, currency)}</dd>
      {minor(taxTotal) > 0 && (
        <>
          <dt className="text-muted-foreground">
            {t('invoices.vat', { rate: Number(vatRatePct) })}
          </dt>
          <dd className="tabular text-right">{f.money(taxTotal, currency)}</dd>
        </>
      )}
      <dt className="font-semibold">{t('quotations.estimatedTotal')}</dt>
      <dd className="tabular text-right font-semibold">{f.money(total, currency)}</dd>
    </dl>
  );
}

export function QuotationDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [acceptOpen, setAcceptOpen] = React.useState(false);
  const [declineOpen, setDeclineOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const query = useQuery({
    queryKey: opsKeys.quotation(id),
    queryFn: () => api<QuotationDetailDto>(`/quotations/${id}`),
  });
  const q = query.data;
  const refresh = (next?: QuotationDetailDto) => {
    if (next) qc.setQueryData(opsKeys.quotation(id), next);
    void qc.invalidateQueries({ queryKey: opsKeys.quotations });
  };
  const pdf = useMutation({
    mutationFn: () =>
      download(`/quotations/${id}/pdf`, undefined, `${q?.quotationNumber ?? 'quotation'}.pdf`),
    onError: (err) => showApiError(err),
  });
  const copy = useMutation({
    mutationFn: () => api<QuotationDetailDto>(`/quotations/${id}/copy`, { method: 'POST' }),
    onSuccess: (next) => {
      refresh();
      toast.success(t('quotations.copied'));
      void navigate(`/quotations/${next.id}/edit`);
    },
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
  if (query.isError || !q) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  const open = q.status === 'SENT' && !q.expired;
  const canAnswer = open && can('quotations.approve');
  const canConvert =
    q.status === 'ACCEPTED' &&
    !q.convertedAt &&
    q.priceableLines > 0 &&
    can('quotations.approve') &&
    can('pricing.create');
  const currencyMismatch = q.currency !== q.customerCurrency;

  const send = () =>
    confirm({
      title: t('quotations.sendTitle'),
      description: t('quotations.sendDescription', { customer: q.customer.name }),
      confirmLabel: t('quotations.send'),
      onConfirm: async () => {
        try {
          const next = await api<QuotationDetailDto>(`/quotations/${id}/send`, { method: 'POST' });
          refresh(next);
          toast.success(t('quotations.sent', { number: next.quotationNumber }));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });
  const remove = () =>
    confirm({
      title: t('quotations.deleteTitle'),
      description: t('quotations.deleteDescription'),
      confirmLabel: t('common.delete'),
      destructive: true,
      onConfirm: async () => {
        try {
          await api(`/quotations/${id}`, { method: 'DELETE' });
          qc.removeQueries({ queryKey: opsKeys.quotation(id) });
          void qc.invalidateQueries({ queryKey: opsKeys.quotations });
          toast.success(t('quotations.deleted'));
          void navigate('/quotations');
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });
  const convert = () =>
    confirm({
      title: t('quotations.convertTitle'),
      description: t('quotations.convertDescription', {
        count: q.priceableLines,
        customer: q.customer.name,
      }),
      confirmLabel: t('quotations.convert'),
      onConfirm: async () => {
        try {
          const next = await api<QuotationDetailDto>(`/quotations/${id}/price-list`, {
            method: 'POST',
          });
          refresh(next);
          void qc.invalidateQueries({ queryKey: opsKeys.priceLists });
          toast.success(t('quotations.converted'));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {q.quotationNumber
              ? t('quotations.titleNumber', { number: q.quotationNumber })
              : t('quotations.draftTitle')}
            <QuotationStatusBadge status={q.status} expired={q.expired} />
          </span>
        }
        description={`${q.customer.name} · ${q.customer.code}`}
        actions={
          <>
            <Button variant="outline" loading={pdf.isPending} onClick={() => pdf.mutate()}>
              <DownloadIcon /> {t('quotations.downloadPdf')}
            </Button>
            {q.status === 'DRAFT' && can('quotations.edit') && (
              <Button variant="outline" asChild>
                <Link to={`/quotations/${id}/edit`}>
                  <PencilIcon /> {t('quotations.edit')}
                </Link>
              </Button>
            )}
            {q.status === 'DRAFT' && can('quotations.approve') && (
              <Button onClick={send}>
                <SendIcon /> {t('quotations.send')}
              </Button>
            )}
            {canAnswer && (
              <>
                <Button onClick={() => setAcceptOpen(true)}>
                  <CheckIcon /> {t('quotations.recordAccepted')}
                </Button>
                <Button variant="outline" onClick={() => setDeclineOpen(true)}>
                  <XIcon /> {t('quotations.recordDeclined')}
                </Button>
              </>
            )}
            {canConvert && (
              <Button onClick={convert}>
                <TagsIcon /> {t('quotations.convert')}
              </Button>
            )}
            {q.status !== 'DRAFT' && can('quotations.create') && (
              <Button variant="outline" loading={copy.isPending} onClick={() => copy.mutate()}>
                <CopyIcon /> {t('quotations.copy')}
              </Button>
            )}
            {q.status === 'SENT' && can('quotations.approve') && (
              <Button
                variant="ghost"
                className="text-destructive"
                onClick={() => setCancelOpen(true)}
              >
                <BanIcon /> {t('quotations.cancel')}
              </Button>
            )}
            {q.status === 'DRAFT' && can('quotations.delete') && (
              <Button variant="ghost" className="text-destructive" onClick={remove}>
                <Trash2Icon /> {t('common.delete')}
              </Button>
            )}
          </>
        }
      />
      <QuotationBanner q={q} currencyMismatch={currencyMismatch && canConvert} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="grid gap-6">
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="text-sm">
                <p className="text-muted-foreground mb-1 text-xs uppercase tracking-wide">
                  {t('quotations.fields.title')}
                </p>
                <p className="font-medium">{q.title}</p>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:text-right">
                <dt className="text-muted-foreground sm:text-left">
                  {t('quotations.fields.number')}
                </dt>
                <dd className="font-medium">{q.quotationNumber ?? t('quotations.notSent')}</dd>
                {q.issueDate && (
                  <>
                    <dt className="text-muted-foreground sm:text-left">
                      {t('quotations.fields.issueDate')}
                    </dt>
                    <dd className="tabular">{f.date(dateOnlyAsInstant(q.issueDate))}</dd>
                  </>
                )}
                <dt className="text-muted-foreground sm:text-left">
                  {t('quotations.fields.validUntil')}
                </dt>
                <dd className="tabular">{f.date(dateOnlyAsInstant(q.validUntil))}</dd>
                <dt className="text-muted-foreground sm:text-left">{t('invoices.currency')}</dt>
                <dd>{q.currency}</dd>
              </dl>
            </div>
            <QuotationLinesTable lines={q.lines} currency={q.currency} />
            <QuotationTotals {...q} />
            {q.notes && (
              <div className="text-sm">
                <p className="text-muted-foreground mb-1 text-xs uppercase tracking-wide">
                  {t('quotations.fields.notes')}
                </p>
                <p className="whitespace-pre-line">{q.notes}</p>
              </div>
            )}
            <p className="text-muted-foreground text-xs">{t('quotations.disclaimer')}</p>
          </CardContent>
        </Card>
        <Card className="content-start">
          <CardHeader>
            <CardTitle>{t('quotations.history')}</CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground grid gap-1.5 text-sm">
            <p>
              {t('quotations.createdBy', {
                name: q.createdBy ?? t('common.unknown'),
                date: f.dateTime(q.createdAt),
              })}
            </p>
            {q.copiedFrom && (
              <p>
                {t('quotations.copiedFrom')}{' '}
                <Link
                  to={`/quotations/${q.copiedFrom.id}`}
                  className="text-primary font-medium hover:underline"
                >
                  {q.copiedFrom.quotationNumber ?? t('quotations.draftTitle')}
                </Link>
              </p>
            )}
            {q.sentAt && (
              <p>
                {t('quotations.sentBy', {
                  name: q.sentBy ?? t('common.unknown'),
                  date: f.dateTime(q.sentAt),
                })}
              </p>
            )}
            {q.respondedAt && (
              <p>
                {t(
                  `quotations.answer.${q.status === 'DECLINED' ? 'declined' : 'accepted'}${
                    q.responseChannel === 'PORTAL' ? 'Portal' : 'Staff'
                  }`,
                  { name: q.respondedBy ?? t('common.unknown'), date: f.dateTime(q.respondedAt) },
                )}
              </p>
            )}
            {q.cancelledAt && (
              <p>{t('quotations.cancelledOn', { date: f.dateTime(q.cancelledAt) })}</p>
            )}
            {q.convertedAt && (
              <p>
                {t('quotations.convertedOn', { date: f.dateTime(q.convertedAt) })}{' '}
                {q.priceList &&
                  (can('pricing.view') ? (
                    <Link
                      to={`/catalog/price-lists/${q.priceList.id}`}
                      className="text-primary font-medium hover:underline"
                    >
                      {q.priceList.name}
                    </Link>
                  ) : (
                    q.priceList.name
                  ))}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      <AcceptDialog
        open={acceptOpen}
        onOpenChange={setAcceptOpen}
        number={q.quotationNumber ?? ''}
        onConfirm={async (note) => {
          const next = await api<QuotationDetailDto>(`/quotations/${id}/accept`, {
            method: 'POST',
            body: { note },
          });
          refresh(next);
          toast.success(t('quotations.acceptedToast'));
        }}
      />
      <ReasonDialog
        open={declineOpen}
        onOpenChange={setDeclineOpen}
        title={t('quotations.declineTitle', { number: q.quotationNumber })}
        description={t('quotations.declineDescription')}
        label={t('quotations.declineReason')}
        confirmLabel={t('quotations.recordDeclined')}
        onConfirm={async (reason) => {
          const next = await api<QuotationDetailDto>(`/quotations/${id}/decline`, {
            method: 'POST',
            body: { reason },
          });
          refresh(next);
          toast.success(t('quotations.declinedToast'));
        }}
      />
      <ReasonDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={t('quotations.cancelTitle', { number: q.quotationNumber })}
        description={t('quotations.cancelDescription')}
        confirmLabel={t('quotations.cancel')}
        onConfirm={async (reason) => {
          const next = await api<QuotationDetailDto>(`/quotations/${id}/cancel`, {
            method: 'POST',
            body: { reason },
          });
          refresh(next);
          toast.success(t('quotations.cancelledToast'));
        }}
      />
      {confirmDialog}
    </>
  );
}

/** What happened to the quotation, shown above its contents once it is no longer a draft. */
function QuotationBanner({
  q,
  currencyMismatch,
}: {
  q: QuotationDetailDto;
  currencyMismatch: boolean;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (q.status === 'SENT' && q.expired) {
    return (
      <div className="border-warning/40 bg-warning/5 mb-6 rounded-xl border p-4 text-sm">
        <p className="font-medium">
          {t('quotations.expiredBanner', { date: f.date(dateOnlyAsInstant(q.validUntil)) })}
        </p>
        <p className="text-muted-foreground mt-1">{t('quotations.expiredHint')}</p>
      </div>
    );
  }
  if (q.status === 'SENT') {
    return (
      <div className="bg-info/5 border-info/30 mb-6 rounded-xl border p-4 text-sm">
        <p>{t('quotations.awaitingBanner', { date: f.date(dateOnlyAsInstant(q.validUntil)) })}</p>
      </div>
    );
  }
  if (q.status === 'ACCEPTED') {
    return (
      <div className="border-success/40 bg-success/5 mb-6 rounded-xl border p-4 text-sm">
        <p className="font-medium">{t('quotations.acceptedBanner')}</p>
        {q.responseNote && <p className="text-muted-foreground mt-1">{q.responseNote}</p>}
        {!q.convertedAt && q.priceableLines === 0 && (
          <p className="text-muted-foreground mt-1">{t('quotations.noPriceableLines')}</p>
        )}
        {currencyMismatch && (
          <p className="text-muted-foreground mt-1">
            {t('quotations.currencyMismatch', {
              currency: q.currency,
              customerCurrency: q.customerCurrency,
            })}
          </p>
        )}
      </div>
    );
  }
  if (q.status === 'DECLINED' || q.status === 'CANCELLED') {
    return (
      <div className="bg-destructive/5 border-destructive/30 mb-6 rounded-xl border p-4 text-sm">
        <p className="font-medium">
          {q.status === 'DECLINED'
            ? t('quotations.declinedBanner')
            : t('quotations.cancelledBanner')}
        </p>
        {(q.status === 'DECLINED' ? q.responseNote : q.cancelReason) && (
          <p className="text-muted-foreground mt-1">
            {q.status === 'DECLINED' ? q.responseNote : q.cancelReason}
          </p>
        )}
      </div>
    );
  }
  return null;
}

type AcceptValues = z.input<typeof quotationAcceptSchema>;

/** Records that the customer accepted, with an optional note (how and by whom). */
export function AcceptDialog({
  open,
  onOpenChange,
  number,
  title,
  description,
  noteHint,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  number: string;
  /** Defaults are worded for staff recording the customer's answer. */
  title?: string;
  description?: string;
  noteHint?: string;
  confirmLabel?: string;
  onConfirm: (note: string | null) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const form = useForm<AcceptValues>({
    resolver: zodResolver(quotationAcceptSchema),
    defaultValues: { note: '' },
  });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) form.reset({ note: '' });
  }, [open, form]);

  const submit = form.handleSubmit(async ({ note }) => {
    setBusy(true);
    try {
      await onConfirm(note || null);
      onOpenChange(false);
    } catch (err) {
      showApiError(err, form);
    } finally {
      setBusy(false);
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title ?? t('quotations.acceptTitle', { number })}</DialogTitle>
          <DialogDescription>{description ?? t('quotations.acceptDescription')}</DialogDescription>
        </DialogHeader>
        <form id="accept-form" noValidate onSubmit={submit}>
          <Field
            label={t('quotations.acceptNote')}
            htmlFor="accept-note"
            error={form.formState.errors.note?.message}
            hint={noteHint ?? t('quotations.acceptNoteHint')}
          >
            <Textarea rows={3} {...form.register('note')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="accept-form" loading={busy}>
            {confirmLabel ?? t('quotations.confirmAccept')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
