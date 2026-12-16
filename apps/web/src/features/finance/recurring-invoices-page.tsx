/** Recurring invoices: the list of schedules and one schedule's page with its billing history. */
import {
  RECURRING_INVOICE_STATUSES,
  type RecurringInvoiceDetailDto,
  type RecurringInvoiceRunDto,
  type RecurringInvoiceSummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  BanIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RepeatIcon,
  SearchIcon,
  XIcon,
  ZapIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { useAuth, useSession } from '@/features/auth/auth-context';
import { InvoiceStatusBadge, RecurringRunBadge, RecurringStatusBadge } from '@/features/ops/badges';
import { opsKeys, todayInZone } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { localizeMessage } from '@/lib/messages';
import type { Paginated } from '@/lib/types';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { dateOnlyAsInstant } from './money';

const ALL = '__all';

/** "1 Dec 2026 – 31 Dec 2026" for a period given as calendar dates. */
function usePeriodLabel() {
  const f = useFormatters();
  return (start: string, end: string) =>
    `${f.date(dateOnlyAsInstant(start))} – ${f.date(dateOnlyAsInstant(end))}`;
}

export function RecurringInvoicesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [status, setStatus] = React.useState(ALL);
  const [customer, setCustomer] = React.useState<CustomerRef | null>(null);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced, status, customer]);

  const filters = {
    search: debounced || undefined,
    status: status === ALL ? undefined : status,
    customerId: customer?.id,
  };
  const query = useQuery({
    queryKey: [...opsKeys.recurringInvoices, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<RecurringInvoiceSummaryDto>>('/recurring-invoices', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<RecurringInvoiceSummaryDto, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('recurringInvoices.fields.name'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{r.name}</div>
            <div className="text-muted-foreground text-xs">{r.branch.name}</div>
          </div>
        ),
      },
      {
        id: 'customer',
        header: t('invoices.fields.customer'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="truncate">{r.customer.name}</div>
            <div className="text-muted-foreground text-xs">{r.customer.code}</div>
          </div>
        ),
      },
      {
        id: 'frequency',
        header: t('recurringInvoices.fields.frequency'),
        cell: ({ row }) => t(`recurringFrequency.${row.original.frequency}`),
      },
      {
        id: 'next',
        header: t('recurringInvoices.fields.nextBilling'),
        cell: ({ row: { original: r } }) =>
          r.nextPeriod && r.status === 'ACTIVE' ? (
            <span className="tabular">{f.date(dateOnlyAsInstant(r.nextPeriod.runDate))}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'status',
        header: t('invoices.fields.status'),
        cell: ({ row: { original: r } }) => (
          <div className="flex flex-wrap gap-1">
            <RecurringStatusBadge status={r.status} />
            {r.lastRun?.status === 'FAILED' && <RecurringRunBadge status="FAILED" />}
          </div>
        ),
      },
      {
        id: 'fixed',
        header: () => (
          <div className="text-right">{t('recurringInvoices.fields.fixedCharges')}</div>
        ),
        cell: ({ row: { original: r } }) => (
          <div className="tabular text-right">
            {Number(r.fixedSubtotal) > 0 ? f.money(r.fixedSubtotal, r.currency) : '—'}
            {r.includeOrders && (
              <div className="text-muted-foreground text-xs">
                {t('recurringInvoices.plusOrders')}
              </div>
            )}
          </div>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(debounced) || status !== ALL || Boolean(customer);
  const clear = () => {
    setSearch('');
    setStatus(ALL);
    setCustomer(null);
  };

  return (
    <>
      <PageHeader
        title={t('recurringInvoices.title')}
        description={t('recurringInvoices.description')}
        actions={
          can('invoices.create') && (
            <Button asChild>
              <Link to="/recurring-invoices/new">
                <PlusIcon /> {t('recurringInvoices.create')}
              </Link>
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-64">
          <Label htmlFor="ri-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="ri-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('recurringInvoices.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="grid gap-1.5 lg:w-60">
          <Label htmlFor="ri-filter-customer" className="text-muted-foreground text-xs">
            {t('invoices.fields.customer')}
          </Label>
          <CustomerPicker
            id="ri-filter-customer"
            value={customer}
            onChange={setCustomer}
            placeholder={t('invoices.anyCustomer')}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ri-filter-status" className="text-muted-foreground text-xs">
            {t('invoices.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="ri-filter-status" className="lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('invoices.anyStatus')}</SelectItem>
              {RECURRING_INVOICE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`recurringStatus.${s}`)}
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
          onRowClick={(r) => void navigate(`/recurring-invoices/${r.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('recurringInvoices.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={RepeatIcon}
                title={t('recurringInvoices.empty')}
                description={t('recurringInvoices.emptyDescription')}
                action={
                  can('invoices.create') && (
                    <Button asChild size="sm">
                      <Link to="/recurring-invoices/new">
                        <PlusIcon /> {t('recurringInvoices.create')}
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

export function RecurringInvoiceDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { tenant } = useSession();
  const periodLabel = usePeriodLabel();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const query = useQuery({
    queryKey: opsKeys.recurringInvoice(id),
    queryFn: () => api<RecurringInvoiceDetailDto>(`/recurring-invoices/${id}`),
  });
  const r = query.data;
  const refresh = (next: RecurringInvoiceDetailDto) => {
    qc.setQueryData(opsKeys.recurringInvoice(id), next);
    void qc.invalidateQueries({ queryKey: opsKeys.recurringInvoices });
  };
  const action = useMutation({
    mutationFn: (a: 'pause' | 'resume' | 'run') =>
      api<RecurringInvoiceDetailDto>(`/recurring-invoices/${id}/${a}`, { method: 'POST' }),
    onSuccess: (next, a) => {
      const before = r;
      refresh(next);
      if (a === 'run') {
        void qc.invalidateQueries({ queryKey: opsKeys.invoices });
        if (next.lastRun?.status === 'FAILED') toast.error(t('recurringInvoices.failedBanner'));
        else if (next.nextPeriod?.start !== before?.nextPeriod?.start || next.status === 'ENDED')
          toast.success(t('recurringInvoices.billed'));
        else toast.info(t('recurringInvoices.nothingDue'));
      } else {
        toast.success(t(a === 'pause' ? 'recurringInvoices.paused' : 'recurringInvoices.resumed'));
      }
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
  if (query.isError || !r) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  const canManage = can('invoices.create');
  const canRunAs = !r.autoIssue || can('invoices.approve');
  const end = () =>
    confirm({
      title: t('recurringInvoices.endTitle'),
      description: t('recurringInvoices.endDescription', { name: r.name }),
      confirmLabel: t('recurringInvoices.end'),
      destructive: true,
      onConfirm: async () => {
        try {
          refresh(
            await api<RecurringInvoiceDetailDto>(`/recurring-invoices/${id}/end`, {
              method: 'POST',
            }),
          );
          toast.success(t('recurringInvoices.ended'));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });
  const runDue =
    r.status === 'ACTIVE' && r.nextPeriod
      ? r.nextPeriod.runDate <= todayInZone(tenant.settings.timezone)
      : false;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name}
            <RecurringStatusBadge status={r.status} />
          </span>
        }
        description={`${r.customer.name} · ${r.customer.code}`}
        actions={
          canManage &&
          r.status !== 'ENDED' && (
            <>
              <Button variant="outline" asChild>
                <Link to={`/recurring-invoices/${id}/edit`}>
                  <PencilIcon /> {t('recurringInvoices.edit')}
                </Link>
              </Button>
              {r.status === 'ACTIVE' && (
                <>
                  <Button
                    variant={runDue ? 'default' : 'outline'}
                    loading={action.isPending && action.variables === 'run'}
                    onClick={() => action.mutate('run')}
                  >
                    <ZapIcon /> {t('recurringInvoices.billNow')}
                  </Button>
                  <Button
                    variant="outline"
                    loading={action.isPending && action.variables === 'pause'}
                    onClick={() => action.mutate('pause')}
                  >
                    <PauseIcon /> {t('recurringInvoices.pause')}
                  </Button>
                </>
              )}
              {r.status === 'PAUSED' && canRunAs && (
                <Button
                  loading={action.isPending && action.variables === 'resume'}
                  onClick={() => action.mutate('resume')}
                >
                  <PlayIcon /> {t('recurringInvoices.resume')}
                </Button>
              )}
              <Button variant="ghost" className="text-destructive" onClick={end}>
                <BanIcon /> {t('recurringInvoices.end')}
              </Button>
            </>
          )
        }
      />
      {r.lastRun?.status === 'FAILED' && r.status !== 'ENDED' && (
        <div
          role="status"
          className="border-destructive/40 bg-destructive/5 mb-4 rounded-lg border p-3 text-sm"
        >
          <p className="font-medium">{t('recurringInvoices.failedBanner')}</p>
          {r.runs[0]?.message && (
            <p className="text-muted-foreground mt-1">{localizeMessage(r.runs[0].message)}</p>
          )}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          <Card>
            <CardContent className="grid gap-6">
              <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <Detail label={t('recurringInvoices.fields.frequency')}>
                  {t(`recurringFrequency.${r.frequency}`)}
                </Detail>
                <Detail label={t('orders.fields.branch')}>{r.branch.name}</Detail>
                <Detail label={t('recurringInvoices.fields.startDate')}>
                  {f.date(dateOnlyAsInstant(r.startDate))}
                </Detail>
                <Detail label={t('recurringInvoices.fields.endDate')}>
                  {r.endDate ? f.date(dateOnlyAsInstant(r.endDate)) : t('recurringInvoices.noEnd')}
                </Detail>
                <Detail label={t('recurringInvoices.fields.nextPeriod')}>
                  {r.nextPeriod && r.status !== 'ENDED'
                    ? periodLabel(r.nextPeriod.start, r.nextPeriod.end)
                    : '—'}
                </Detail>
                <Detail label={t('recurringInvoices.fields.nextBilling')}>
                  {r.nextPeriod && r.status === 'ACTIVE'
                    ? f.date(dateOnlyAsInstant(r.nextPeriod.runDate))
                    : '—'}
                </Detail>
                <Detail label={t('recurringInvoices.fields.orders')}>
                  {r.includeOrders
                    ? t('recurringInvoices.ordersIncluded')
                    : t('recurringInvoices.ordersExcluded')}
                </Detail>
                <Detail label={t('recurringInvoices.fields.issuing')}>
                  {r.autoIssue
                    ? t('recurringInvoices.issueAutomatically')
                    : t('recurringInvoices.leaveDraft')}
                </Detail>
              </dl>
              <div className="grid gap-2">
                <h2 className="text-sm font-semibold">{t('recurringInvoices.fixedTitle')}</h2>
                {r.lines.length ? (
                  <div className="overflow-x-auto rounded-lg border">
                    <Table>
                      <TableHeader className="bg-muted/40">
                        <TableRow className="hover:bg-transparent">
                          <TableHead>{t('invoices.lines.description')}</TableHead>
                          <TableHead className="text-right">
                            {t('invoices.lines.quantity')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('invoices.lines.unitPrice')}
                          </TableHead>
                          <TableHead className="text-right">{t('invoices.lines.amount')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {r.lines.map((l) => (
                          <TableRow key={l.id} className="hover:bg-transparent">
                            <TableCell className="whitespace-normal">{l.description}</TableCell>
                            <TableCell className="tabular text-right">
                              {f.number(Number(l.quantity))}{' '}
                              <span className="text-muted-foreground text-xs">
                                {l.unit === 'kg' ? t('invoices.unitKg') : t('invoices.unitPcs')}
                              </span>
                            </TableCell>
                            <TableCell className="tabular text-right">
                              {f.money(l.unitPrice, r.currency)}
                            </TableCell>
                            <TableCell className="tabular text-right">
                              {f.money(l.amount, r.currency)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">{t('recurringInvoices.noFixed')}</p>
                )}
                {r.lines.length > 0 && (
                  <p className="text-right text-sm">
                    {t('recurringInvoices.fixedSubtotal')}{' '}
                    <span className="tabular font-semibold">
                      {f.money(r.fixedSubtotal, r.currency)}
                    </span>
                  </p>
                )}
              </div>
              {r.notes && (
                <div className="text-sm">
                  <p className="text-muted-foreground mb-1 text-xs uppercase tracking-wide">
                    {t('recurringInvoices.fields.notes')}
                  </p>
                  <p className="whitespace-pre-line">{r.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>
          <RunsCard runs={r.runs} currency={r.currency} />
        </div>
        <Card className="content-start">
          <CardHeader>
            <CardTitle>{t('recurringInvoices.howItWorks')}</CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground grid gap-2 text-sm">
            <p>{t('recurringInvoices.inArrears')}</p>
            <p>{t('recurringInvoices.runsAs', { name: r.actingUser.name })}</p>
            {r.includeOrders && <p>{t('recurringInvoices.ordersRule')}</p>}
            <p>{t('recurringInvoices.createdOn', { date: f.dateTime(r.createdAt) })}</p>
          </CardContent>
        </Card>
      </div>
      {confirmDialog}
    </>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function RunsCard({ runs, currency }: { runs: RecurringInvoiceRunDto[]; currency: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const periodLabel = usePeriodLabel();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('recurringInvoices.runsTitle')}</CardTitle>
        <CardDescription>{t('recurringInvoices.runsDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        {runs.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('recurringInvoices.noRuns')}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('recurringInvoices.fields.period')}</TableHead>
                  <TableHead>{t('invoices.fields.status')}</TableHead>
                  <TableHead>{t('recurringInvoices.fields.invoice')}</TableHead>
                  <TableHead className="text-right">{t('invoices.fields.total')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id} className="hover:bg-transparent">
                    <TableCell className="whitespace-normal">
                      <div className="tabular">{periodLabel(run.periodStart, run.periodEnd)}</div>
                      {run.message && (
                        <div className="text-muted-foreground max-w-sm text-xs">
                          {localizeMessage(run.message)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <RecurringRunBadge status={run.status} />
                    </TableCell>
                    <TableCell>
                      {run.invoice ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/invoices/${run.invoice.id}`}
                            className="text-primary font-medium hover:underline"
                          >
                            {run.invoice.invoiceNumber ?? t('invoices.draft')}
                          </Link>
                          <InvoiceStatusBadge status={run.invoice.status} />
                          {run.orders > 0 && (
                            <Badge variant="outline">
                              {t('recurringInvoices.ordersCount', { count: run.orders })}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      {run.invoice ? f.money(run.invoice.total, currency) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
