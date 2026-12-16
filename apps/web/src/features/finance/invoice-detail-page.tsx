import { invoiceUpdateSchema, type InvoiceDetailDto } from '@linenflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BanIcon,
  DownloadIcon,
  FileCheck2Icon,
  FileMinusIcon,
  InfoIcon,
  RepeatIcon,
  ReceiptIcon,
  Trash2Icon,
} from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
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
import { Separator } from '@/components/ui/separator';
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
import { useAuth, useSession } from '@/features/auth/auth-context';
import { InvoiceMobileMoney } from '@/features/payment-collection/components';
import { CreditNoteStatusBadge, InvoiceStatusBadge, OrderStatusBadge } from '@/features/ops/badges';
import { invalidateOperations, opsKeys, todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { CreditNoteDialog } from './credit-note-dialog';
import { dateOnlyAsInstant, minor } from './money';
import { RecordPaymentDialog } from './payment-dialog';
import { ReasonDialog } from './reason-dialog';

type NotesValues = z.input<typeof invoiceUpdateSchema>;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function InvoiceDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { tenant } = useSession();
  const { confirm, dialog } = useConfirm();
  const [issueOpen, setIssueOpen] = React.useState(false);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [payOpen, setPayOpen] = React.useState(false);
  const [creditOpen, setCreditOpen] = React.useState(false);

  const query = useQuery({
    queryKey: opsKeys.invoice(id),
    queryFn: () => api<InvoiceDetailDto>(`/invoices/${id}`),
  });
  const inv = query.data;

  const pdf = useMutation({
    mutationFn: () =>
      download(`/invoices/${id}/pdf`, undefined, `${inv?.invoiceNumber ?? 'invoice-draft'}.pdf`),
    onError: (err) => showApiError(err),
  });

  const refresh = () => {
    invalidateOperations(qc);
    void qc.invalidateQueries({ queryKey: opsKeys.invoice(id) });
  };

  if (query.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-96 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }
  if (query.isError || !inv) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  const isDraft = inv.status === 'DRAFT';
  const isOpen = inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID';
  // Voiding needs no payments and no credit notes on the invoice (void those first).
  const canVoid =
    can('invoices.approve') &&
    (isOpen || inv.status === 'PAID') &&
    minor(inv.amountPaid) === 0 &&
    minor(inv.amountCredited) === 0;
  const canCredit = can('invoices.approve') && isOpen && minor(inv.balance) > 0;
  const title = inv.invoiceNumber
    ? t('invoices.titleNumber', { number: inv.invoiceNumber })
    : t('invoices.draftTitle');

  const remove = () =>
    confirm({
      title: t('invoices.deleteTitle'),
      description: t('invoices.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/invoices/${id}`, { method: 'DELETE' });
          invalidateOperations(qc);
          toast.success(t('invoices.deleted'));
          void navigate('/invoices');
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  const termsDays = inv.issueDate && inv.dueDate ? daysBetween(inv.issueDate, inv.dueDate) : null;
  const hasTax = minor(inv.taxTotal) > 0;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {title}
            <InvoiceStatusBadge status={inv.status} overdue={inv.isOverdue} />
          </span>
        }
        description={`${inv.customer.name} · ${inv.customer.code} · ${inv.branch.name}`}
        actions={
          <>
            <Button variant="outline" loading={pdf.isPending} onClick={() => pdf.mutate()}>
              <DownloadIcon /> {t('invoices.downloadPdf')}
            </Button>
            {isOpen && can('payments.create') && (
              <Button variant="outline" onClick={() => setPayOpen(true)}>
                <ReceiptIcon /> {t('invoices.recordPayment')}
              </Button>
            )}
            {canCredit && (
              <Button variant="outline" onClick={() => setCreditOpen(true)}>
                <FileMinusIcon /> {t('creditNotes.issue')}
              </Button>
            )}
            {isDraft && can('invoices.delete') && (
              <Button variant="ghost" className="text-destructive" onClick={remove}>
                <Trash2Icon /> {t('invoices.deleteDraft')}
              </Button>
            )}
            {canVoid && (
              <Button
                variant="ghost"
                className="text-destructive"
                onClick={() => setVoidOpen(true)}
              >
                <BanIcon /> {t('invoices.void')}
              </Button>
            )}
            {isDraft && can('invoices.approve') && (
              <Button onClick={() => setIssueOpen(true)}>
                <FileCheck2Icon /> {t('invoices.issue')}
              </Button>
            )}
          </>
        }
      />

      {inv.status === 'VOID' && (
        <div className="bg-destructive/5 border-destructive/30 mb-6 rounded-xl border p-4 text-sm">
          <p className="font-medium">
            {t('invoices.voidedOn', { date: f.dateTime(inv.voidedAt) })}
          </p>
          {inv.voidReason && <p className="text-muted-foreground mt-1">{inv.voidReason}</p>}
        </div>
      )}
      {inv.recurring && (
        <div className="bg-muted/50 text-muted-foreground mb-6 flex gap-2 rounded-xl border p-4 text-sm">
          <RepeatIcon className="mt-0.5 size-4 shrink-0" />
          <p>
            {t('invoices.fromRecurring', {
              start: f.date(dateOnlyAsInstant(inv.recurring.periodStart)),
              end: f.date(dateOnlyAsInstant(inv.recurring.periodEnd)),
            })}{' '}
            <Link
              to={`/recurring-invoices/${inv.recurring.id}`}
              className="text-primary font-medium hover:underline"
            >
              {inv.recurring.name}
            </Link>
          </p>
        </div>
      )}
      {isDraft && (
        <div className="bg-muted/50 text-muted-foreground mb-6 flex gap-2 rounded-xl border p-4 text-sm">
          <InfoIcon className="mt-0.5 size-4 shrink-0" />
          <p>{t('invoices.draftNotice')}</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="grid gap-6">
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="text-sm">
                <p className="text-muted-foreground mb-1 text-xs uppercase tracking-wide">
                  {t('invoices.billTo')}
                </p>
                <p className="font-medium">{inv.billingName ?? inv.customer.name}</p>
                {inv.billingAddress && (
                  <p className="text-muted-foreground whitespace-pre-line">{inv.billingAddress}</p>
                )}
                {inv.billingTin && (
                  <p className="text-muted-foreground">
                    {t('invoices.tin')}: {inv.billingTin}
                  </p>
                )}
                {inv.billingVrn && (
                  <p className="text-muted-foreground">
                    {t('invoices.vrn')}: {inv.billingVrn}
                  </p>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:text-right">
                <dt className="text-muted-foreground sm:text-left">
                  {t('invoices.fields.number')}
                </dt>
                <dd className="font-medium">{inv.invoiceNumber ?? t('invoices.draft')}</dd>
                <dt className="text-muted-foreground sm:text-left">
                  {t('invoices.fields.issueDate')}
                </dt>
                <dd className="tabular">{f.date(dateOnlyAsInstant(inv.issueDate))}</dd>
                <dt className="text-muted-foreground sm:text-left">
                  {t('invoices.fields.dueDate')}
                </dt>
                <dd className="tabular">{f.date(dateOnlyAsInstant(inv.dueDate))}</dd>
                {termsDays !== null && (
                  <>
                    <dt className="text-muted-foreground sm:text-left">{t('invoices.terms')}</dt>
                    <dd>{t('invoices.termsDays', { count: termsDays })}</dd>
                  </>
                )}
                <dt className="text-muted-foreground sm:text-left">{t('invoices.currency')}</dt>
                <dd>{inv.currency}</dd>
              </dl>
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
                  {inv.lines.map((l) => (
                    <TableRow key={l.id} className="hover:bg-transparent">
                      <TableCell className="whitespace-normal">{l.description}</TableCell>
                      <TableCell className="tabular text-right">
                        {f.number(Number(l.quantity))}{' '}
                        <span className="text-muted-foreground text-xs">
                          {l.unit === 'KG' ? t('invoices.unitKg') : t('invoices.unitPcs')}
                        </span>
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(l.unitPrice, inv.currency)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(l.amount, inv.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{t('invoices.subtotal')}</dt>
              <dd className="tabular text-right">{f.money(inv.subtotal, inv.currency)}</dd>
              {hasTax && (
                <>
                  <dt className="text-muted-foreground">
                    {t('invoices.vat', { rate: Number(inv.vatRatePct) })}
                  </dt>
                  <dd className="tabular text-right">{f.money(inv.taxTotal, inv.currency)}</dd>
                </>
              )}
              <dt className="font-semibold">{t('invoices.fields.total')}</dt>
              <dd className="tabular text-right font-semibold">
                {f.money(inv.total, inv.currency)}
              </dd>
              {!isDraft && inv.status !== 'VOID' && (
                <>
                  <dt className="text-muted-foreground">{t('invoices.paid')}</dt>
                  <dd className="tabular text-right">{f.money(inv.amountPaid, inv.currency)}</dd>
                  {minor(inv.amountCredited) > 0 && (
                    <>
                      <dt className="text-muted-foreground">{t('invoices.credited')}</dt>
                      <dd className="tabular text-right">
                        {f.money(inv.amountCredited, inv.currency)}
                      </dd>
                    </>
                  )}
                  <dt className="font-semibold">{t('invoices.fields.balance')}</dt>
                  <dd className="tabular text-right font-semibold">
                    {f.money(inv.balance, inv.currency)}
                  </dd>
                </>
              )}
            </dl>
            <p className="text-muted-foreground text-xs">{t('invoices.fiscalDisclaimer')}</p>
          </CardContent>
        </Card>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('invoices.orders')}</CardTitle>
            </CardHeader>
            <CardContent>
              {inv.orders.length ? (
                <ul className="grid gap-2 text-sm">
                  {inv.orders.map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-2">
                      {can('orders.view') ? (
                        <Link
                          to={`/orders/${o.id}`}
                          className="text-primary font-medium hover:underline"
                        >
                          {o.orderNumber}
                        </Link>
                      ) : (
                        <span className="font-medium">{o.orderNumber}</span>
                      )}
                      <OrderStatusBadge status={o.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-sm">{t('invoices.noOrders')}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('invoices.payments')}</CardTitle>
            </CardHeader>
            <CardContent>
              {inv.payments.length ? (
                <ul className="grid gap-3 text-sm">
                  {inv.payments.map((p) => (
                    <li key={p.paymentId} className="flex items-start justify-between gap-2">
                      <div>
                        {can('payments.view') ? (
                          <Link
                            to={`/payments?payment=${p.paymentId}`}
                            className="text-primary font-medium hover:underline"
                          >
                            {p.receiptNumber}
                          </Link>
                        ) : (
                          <span className="font-medium">{p.receiptNumber}</span>
                        )}
                        <p className="text-muted-foreground text-xs">
                          {t(`paymentMethod.${p.method}`)} · {f.date(p.receivedAt)}
                        </p>
                      </div>
                      <span className="tabular">{f.money(p.amount, inv.currency)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-sm">{t('invoices.noPayments')}</p>
              )}
            </CardContent>
          </Card>

          {inv.creditNotes.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{t('creditNotes.title')}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="grid gap-3 text-sm">
                  {inv.creditNotes.map((c) => (
                    <li key={c.id} className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Link
                            to={`/credit-notes/${c.id}`}
                            className="text-primary font-medium hover:underline"
                          >
                            {c.creditNoteNumber}
                          </Link>
                          {c.status === 'VOID' && <CreditNoteStatusBadge status={c.status} />}
                        </span>
                        <p className="text-muted-foreground line-clamp-2 text-xs">
                          {f.date(dateOnlyAsInstant(c.issueDate))} · {c.reason}
                        </p>
                      </div>
                      <span
                        className={`tabular ${c.status === 'VOID' ? 'text-muted-foreground line-through' : ''}`}
                      >
                        {f.money(c.total, inv.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {!isDraft && inv.status !== 'VOID' && (
            <InvoiceMobileMoney
              invoice={{
                id: inv.id,
                invoiceNumber: inv.invoiceNumber,
                currency: inv.currency,
                balance: inv.balance,
              }}
              isOpen={isOpen}
            />
          )}

          <NotesCard invoice={inv} editable={isDraft && can('invoices.edit')} onSaved={refresh} />

          <Card>
            <CardContent className="text-muted-foreground grid gap-1 text-xs">
              <p>{t('invoices.createdAt', { date: f.dateTime(inv.createdAt) })}</p>
              {inv.issuedAt && <p>{t('invoices.issuedAt', { date: f.dateTime(inv.issuedAt) })}</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      <IssueDialog
        open={issueOpen}
        onOpenChange={setIssueOpen}
        defaultDate={todayInZone(tenant.settings.timezone)}
        onIssue={async (issueDate) => {
          const issued = await api<InvoiceDetailDto>(`/invoices/${id}/issue`, {
            method: 'POST',
            body: { issueDate },
          });
          refresh();
          toast.success(t('invoices.issued', { number: issued.invoiceNumber ?? '' }));
        }}
      />
      <ReasonDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={t('invoices.voidTitle', { number: inv.invoiceNumber ?? '' })}
        description={t('invoices.voidDescription')}
        confirmLabel={t('invoices.void')}
        onConfirm={async (reason) => {
          await api(`/invoices/${id}/void`, { method: 'POST', body: { reason } });
          refresh();
          toast.success(t('invoices.voided'));
        }}
      />
      {canCredit && (
        <CreditNoteDialog invoice={inv} open={creditOpen} onOpenChange={setCreditOpen} />
      )}
      {isOpen && can('payments.create') && (
        <RecordPaymentDialog
          open={payOpen}
          onOpenChange={setPayOpen}
          customer={{ ...inv.customer, currency: inv.currency }}
          invoiceId={inv.id}
          onRecorded={() => void qc.invalidateQueries({ queryKey: opsKeys.invoice(id) })}
        />
      )}
      {dialog}
    </>
  );
}

function NotesCard({
  invoice,
  editable,
  onSaved,
}: {
  invoice: InvoiceDetailDto;
  editable: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const form = useForm<NotesValues>({
    resolver: zodResolver(invoiceUpdateSchema),
    defaultValues: { notes: invoice.notes ?? '' },
  });
  React.useEffect(() => {
    form.reset({ notes: invoice.notes ?? '' });
  }, [invoice.notes, form]);

  const save = useMutation({
    mutationFn: (body: NotesValues) =>
      api<InvoiceDetailDto>(`/invoices/${invoice.id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast.success(t('invoices.notesSaved'));
      onSaved();
    },
    onError: (err) => showApiError(err, form),
  });

  if (!editable && !invoice.notes) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('invoices.fields.notes')}</CardTitle>
      </CardHeader>
      <CardContent>
        {editable ? (
          <form
            className="grid gap-3"
            noValidate
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <Field
              label={t('invoices.fields.notes')}
              htmlFor="inv-detail-notes"
              error={form.formState.errors.notes?.message}
              hint={t('invoices.notesHint')}
              className="[&>label]:sr-only"
            >
              <Textarea rows={3} {...form.register('notes')} />
            </Field>
            {form.formState.isDirty && (
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={save.isPending}>
                  {t('common.saveChanges')}
                </Button>
              </div>
            )}
          </form>
        ) : (
          <p className="whitespace-pre-line text-sm">{invoice.notes}</p>
        )}
      </CardContent>
    </Card>
  );
}

function IssueDialog({
  open,
  onOpenChange,
  defaultDate,
  onIssue,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDate: string;
  onIssue: (issueDate: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [date, setDate] = React.useState(defaultDate);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) setDate(defaultDate);
  }, [open, defaultDate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onIssue(date);
      onOpenChange(false);
    } catch (err) {
      showApiError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('invoices.issueTitle')}</DialogTitle>
          <DialogDescription>{t('invoices.issueDescription')}</DialogDescription>
        </DialogHeader>
        <form id="invoice-issue" noValidate onSubmit={submit} className="grid gap-3">
          <Field label={t('invoices.fields.issueDate')} htmlFor="issue-date" required>
            <Input
              type="date"
              value={date}
              max={defaultDate}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Separator />
          <p className="text-muted-foreground text-xs">{t('invoices.issueEffects')}</p>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="invoice-issue" loading={busy} disabled={!date}>
            {t('invoices.issue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
