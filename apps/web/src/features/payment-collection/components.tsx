import { zodResolver } from '@hookform/resolvers/zod';
import {
  paymentRequestCreateSchema,
  type PaymentCollectionProviderDto,
  type PaymentRequestDto,
  type PaymentRequestStatus,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2Icon, CircleXIcon, InfoIcon, Loader2Icon, SmartphoneIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api, ApiError } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { inputAmount, minor } from '@/features/finance/money';
import { displayPhone, failureText } from './format';
import {
  isOpenRequest,
  paymentCollectionKeys,
  useInvoicePaymentRequests,
  usePaymentCollectionStatus,
  usePaymentRequest,
} from './queries';

const BADGE: Record<
  PaymentRequestStatus,
  'secondary' | 'info' | 'success' | 'destructive' | 'warning' | 'outline'
> = {
  PENDING: 'secondary',
  SUBMITTED: 'info',
  SUCCEEDED: 'success',
  FAILED: 'destructive',
  EXPIRED: 'warning',
  CANCELLED: 'outline',
};

export function PaymentRequestStatusBadge({ status }: { status: PaymentRequestStatus }) {
  const { t } = useTranslation();
  return <Badge variant={BADGE[status]}>{t(`paymentRequestStatus.${status}`)}</Badge>;
}

type FormValues = z.input<typeof paymentRequestCreateSchema>;

interface InvoiceRef {
  id: string;
  invoiceNumber: string | null;
  currency: string;
  balance: string;
}

/**
 * Asks the customer to pay the invoice from a mobile-money wallet, then follows the request
 * live until the provider settles it. Nothing is recorded until the provider confirms.
 */
export function RequestPaymentDialog({
  open,
  onOpenChange,
  invoice,
  providers,
  suggestedMsisdn,
  reservedMinor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoice: InvoiceRef;
  providers: PaymentCollectionProviderDto[];
  suggestedMsisdn: string | null;
  /** Amount (minor units) already asked for by open requests on this invoice. */
  reservedMinor: number;
}) {
  const { t } = useTranslation();
  const [requestId, setRequestId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) setRequestId(null);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('paymentRequests.requestTitle', { number: invoice.invoiceNumber ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('paymentRequests.requestDescription')}</DialogDescription>
        </DialogHeader>
        {open &&
          (requestId ? (
            <RequestProgress
              requestId={requestId}
              invoiceId={invoice.id}
              onClose={() => onOpenChange(false)}
            />
          ) : (
            <RequestForm
              invoice={invoice}
              providers={providers}
              suggestedMsisdn={suggestedMsisdn}
              reservedMinor={reservedMinor}
              onCancel={() => onOpenChange(false)}
              onCreated={setRequestId}
            />
          ))}
      </DialogContent>
    </Dialog>
  );
}

function RequestForm({
  invoice,
  providers,
  suggestedMsisdn,
  reservedMinor,
  onCancel,
  onCreated,
}: {
  invoice: InvoiceRef;
  providers: PaymentCollectionProviderDto[];
  suggestedMsisdn: string | null;
  reservedMinor: number;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  // One key per attempt: a retried submission (timeout, double click) cannot prompt the customer
  // twice. A refused attempt gets a new key, so the corrected form is a new request.
  const idempotencyKey = React.useRef(crypto.randomUUID());
  const usable = providers.filter((p) => p.currencies.includes(invoice.currency));
  const form = useForm<FormValues>({
    resolver: zodResolver(paymentRequestCreateSchema),
    defaultValues: {
      invoiceId: invoice.id,
      provider: usable[0]?.key ?? '',
      msisdn: suggestedMsisdn ? displayPhone(suggestedMsisdn) : '',
      amount: inputAmount(Math.max(0, minor(invoice.balance) - reservedMinor)),
    },
  });
  const { errors } = form.formState;
  const providerKey = form.watch('provider');
  const provider = usable.find((p) => p.key === providerKey);

  const create = useMutation({
    mutationFn: (body: FormValues) =>
      api<PaymentRequestDto>('/payment-collection/requests', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': idempotencyKey.current },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: paymentCollectionKeys.all });
      qc.setQueryData(paymentCollectionKeys.request(r.id), r);
      onCreated(r.id);
    },
    onError: (err) => {
      if (
        err instanceof ApiError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.code !== 'IDEMPOTENCY_IN_PROGRESS'
      ) {
        idempotencyKey.current = crypto.randomUUID();
      }
      showApiError(err, form);
    },
  });

  if (!usable.length) {
    return (
      <>
        <p className="text-muted-foreground text-sm">
          {t('paymentRequests.noProviderForCurrency', { currency: invoice.currency })}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t('paymentRequests.close')}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <form
        id="payment-request-create"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => create.mutate(v))}
      >
        <div className="bg-muted/50 text-muted-foreground flex gap-2 rounded-lg border px-3 py-2 text-xs">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{t('paymentRequests.notice')}</span>
        </div>
        <Field
          label={t('paymentRequests.fields.provider')}
          htmlFor="pr-provider"
          error={errors.provider?.message}
          required
        >
          {(control) => (
            <Controller
              control={form.control}
              name="provider"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    field.onChange(v);
                    form.setValue('wallet', undefined);
                  }}
                >
                  <SelectTrigger {...control}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {usable.map((p) => (
                      <SelectItem key={p.key} value={p.key}>
                        {p.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>
        {provider && provider.wallets.length > 1 && (
          <Field
            label={t('paymentRequests.fields.wallet')}
            htmlFor="pr-wallet"
            error={errors.wallet?.message}
          >
            {(control) => (
              <Controller
                control={form.control}
                name="wallet"
                render={({ field }) => (
                  <Select value={field.value ?? provider.wallets[0]} onValueChange={field.onChange}>
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {provider.wallets.map((w) => (
                        <SelectItem key={w} value={w}>
                          {t(`mobileWallet.${w}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('paymentRequests.fields.msisdn')}
            htmlFor="pr-msisdn"
            error={errors.msisdn?.message}
            hint={t('paymentRequests.msisdnHint')}
            required
          >
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="+255 7XX XXX XXX"
              {...form.register('msisdn')}
            />
          </Field>
          <Field
            label={t('payments.fields.amountIn', { currency: invoice.currency })}
            htmlFor="pr-amount"
            error={errors.amount?.message}
            required
          >
            <Input inputMode="decimal" className="tabular" {...form.register('amount')} />
          </Field>
        </div>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={create.isPending}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="payment-request-create" loading={create.isPending}>
          <SmartphoneIcon /> {t('paymentRequests.send')}
        </Button>
      </DialogFooter>
    </>
  );
}

function RequestProgress({
  requestId,
  invoiceId,
  onClose,
}: {
  requestId: string;
  invoiceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const query = usePaymentRequest(requestId);
  const r = query.data;
  const status = r?.status;

  // Once settled, refresh the invoice (balance, payments) and the request lists.
  React.useEffect(() => {
    if (!status || isOpenRequest(status)) return;
    void qc.invalidateQueries({ queryKey: paymentCollectionKeys.all });
    if (status === 'SUCCEEDED') {
      invalidateOperations(qc);
      void qc.invalidateQueries({ queryKey: opsKeys.invoice(invoiceId) });
    }
  }, [status, qc, invoiceId]);

  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!r) return <Skeleton className="h-28" />;

  const open = isOpenRequest(r.status);
  const failure = failureText(t, r);
  return (
    <>
      <div className="grid justify-items-center gap-3 py-4 text-center" aria-live="polite">
        {open ? (
          <Loader2Icon className="text-primary size-10 animate-spin" />
        ) : r.status === 'SUCCEEDED' ? (
          <CheckCircle2Icon className="text-success size-10" />
        ) : (
          <CircleXIcon className="text-muted-foreground size-10" />
        )}
        <PaymentRequestStatusBadge status={r.status} />
        <p className="text-sm font-medium">
          {open
            ? t('paymentRequests.waiting', { phone: displayPhone(r.msisdn) })
            : t(`paymentRequests.result.${r.status}`, {
                receipt: r.payment?.receiptNumber ?? '',
              })}
        </p>
        <p className="text-muted-foreground tabular text-sm">
          {f.money(r.amount, r.currency)} · {r.providerName}
        </p>
        {open && (
          <p className="text-muted-foreground text-xs">
            {t('paymentRequests.expiresAt', { time: f.dateTime(r.expiresAt) })}
          </p>
        )}
        {failure && <p className="text-muted-foreground text-xs">{failure}</p>}
      </div>
      <DialogFooter>
        {open && <CancelRequestButton request={r} />}
        <Button onClick={onClose}>
          {open ? t('paymentRequests.closeAndWait') : t('paymentRequests.close')}
        </Button>
      </DialogFooter>
    </>
  );
}

export function CancelRequestButton({
  request,
  size,
}: {
  request: PaymentRequestDto;
  size?: 'sm' | 'default';
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  if (!can('payments.create') || !isOpenRequest(request.status)) return null;
  const cancel = () =>
    confirm({
      title: t('paymentRequests.cancelTitle'),
      description: t('paymentRequests.cancelDescription'),
      confirmLabel: t('paymentRequests.cancel'),
      destructive: true,
      onConfirm: async () => {
        try {
          const r = await api<PaymentRequestDto>(
            `/payment-collection/requests/${request.id}/cancel`,
            { method: 'POST' },
          );
          qc.setQueryData(paymentCollectionKeys.request(r.id), r);
          void qc.invalidateQueries({ queryKey: paymentCollectionKeys.all });
          toast.success(t('paymentRequests.cancelled'));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });
  return (
    <>
      <Button variant="outline" size={size} onClick={cancel}>
        {t('paymentRequests.cancel')}
      </Button>
      {dialog}
    </>
  );
}

/**
 * The invoice page's mobile-money section: the "Request payment" action and the invoice's
 * requests. Renders nothing unless collection is available and the person may see payments.
 */
export function InvoiceMobileMoney({ invoice, isOpen }: { invoice: InvoiceRef; isOpen: boolean }) {
  const { can } = useAuth();
  const status = usePaymentCollectionStatus();
  const available = status.data?.available === true && can('payments.view');
  if (!available) return null;
  return (
    <InvoiceMobileMoneyCard
      invoice={invoice}
      canRequest={isOpen && can('payments.create')}
      providers={status.data?.providers ?? []}
    />
  );
}

function InvoiceMobileMoneyCard({
  invoice,
  canRequest,
  providers,
}: {
  invoice: InvoiceRef;
  canRequest: boolean;
  providers: PaymentCollectionProviderDto[];
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const query = useInvoicePaymentRequests(invoice.id, true);
  const requests = query.data?.data ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{t('paymentRequests.invoiceTitle')}</CardTitle>
        {canRequest && (
          <Button size="sm" onClick={() => setDialogOpen(true)} disabled={!query.data}>
            <SmartphoneIcon /> {t('paymentRequests.request')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div className="grid gap-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : requests.length ? (
          <ul className="grid gap-3 text-sm">
            {requests.map((r) => {
              const failure = failureText(t, r);
              return (
                <li key={r.id} className="grid gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="tabular font-medium">{f.money(r.amount, r.currency)}</span>
                    <PaymentRequestStatusBadge status={r.status} />
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {displayPhone(r.msisdn)} · {r.providerName} · {f.dateTime(r.createdAt)}
                  </p>
                  {r.payment && (
                    <p className="text-xs">
                      <Link
                        to={`/payments?payment=${r.payment.id}`}
                        className="text-primary font-medium hover:underline"
                      >
                        {r.payment.receiptNumber}
                      </Link>
                    </p>
                  )}
                  {failure && <p className="text-muted-foreground text-xs">{failure}</p>}
                  {isOpenRequest(r.status) && (
                    <div>
                      <CancelRequestButton request={r} size="sm" />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            icon={SmartphoneIcon}
            title={t('paymentRequests.invoiceEmpty')}
            description={canRequest ? t('paymentRequests.invoiceEmptyDescription') : undefined}
            className="py-4"
          />
        )}
      </CardContent>
      {canRequest && query.data && (
        <RequestPaymentDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          invoice={invoice}
          providers={providers}
          suggestedMsisdn={query.data.suggestedMsisdn}
          reservedMinor={requests
            .filter((r) => isOpenRequest(r.status))
            .reduce((total, r) => total + minor(r.amount), 0)}
        />
      )}
    </Card>
  );
}
