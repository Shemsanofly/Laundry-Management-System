import type { PaymentDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BanIcon, DownloadIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { checkAllocations, type AllocationValues } from './allocation';
import { AllocationEditor } from './allocation-editor';
import { minor } from './money';
import { useOpenInvoices } from './queries';
import { ReasonDialog } from './reason-dialog';

export function PaymentStatusBadge({ status }: { status: PaymentDto['status'] }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === 'VOID' ? 'destructive' : 'success'}>
      {t(`paymentStatus.${status}`)}
    </Badge>
  );
}

export function PaymentSheet({
  paymentId,
  onClose,
}: {
  paymentId: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Sheet open={Boolean(paymentId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-xl" aria-describedby={undefined}>
        {paymentId ? (
          <PaymentSheetBody paymentId={paymentId} />
        ) : (
          <SheetTitle className="sr-only">{t('payments.title')}</SheetTitle>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </>
  );
}

function PaymentSheetBody({ paymentId }: { paymentId: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [allocating, setAllocating] = React.useState(false);
  const [allocations, setAllocations] = React.useState<AllocationValues>({});

  const payment = useQuery({
    queryKey: [...opsKeys.payments, 'detail', paymentId],
    queryFn: () => api<PaymentDto>(`/payments/${paymentId}`),
  });
  const p = payment.data;
  const unappliedMinor = p ? minor(p.unapplied) : 0;
  const canAllocate = can('payments.create') && p?.status === 'RECORDED' && unappliedMinor > 0;
  const openInvoices = useOpenInvoices(allocating && p ? p.customer.id : null);

  const receipt = useMutation({
    mutationFn: () =>
      download(
        `/payments/${paymentId}/receipt.pdf`,
        undefined,
        `${p?.receiptNumber ?? 'receipt'}.pdf`,
      ),
    onError: (err) => showApiError(err),
  });

  const allocate = useMutation({
    mutationFn: (body: { allocations: { invoiceId: string; amount: string }[] }) =>
      api<PaymentDto>(`/payments/${paymentId}/allocations`, { method: 'POST', body }),
    onSuccess: () => {
      invalidateOperations(qc);
      toast.success(t('payments.allocated'));
      setAllocating(false);
      setAllocations({});
    },
    onError: (err) => showApiError(err),
  });

  if (payment.isPending) {
    return (
      <div className="grid gap-4 p-6">
        <SheetTitle className="sr-only">{t('common.loading')}</SheetTitle>
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (payment.isError || !p) {
    return (
      <>
        <SheetTitle className="sr-only">{t('errors.loadFailed')}</SheetTitle>
        <ErrorState error={payment.error} onRetry={() => void payment.refetch()} />
      </>
    );
  }

  const invoices = openInvoices.data ?? [];
  const check = checkAllocations(allocations, invoices, unappliedMinor);

  return (
    <>
      <SheetHeader>
        <div className="flex items-center gap-2">
          <SheetTitle>{t('payments.receiptTitle', { number: p.receiptNumber })}</SheetTitle>
          <PaymentStatusBadge status={p.status} />
        </div>
        <SheetDescription>
          {p.customer.name} · {p.customer.code}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="grid content-start gap-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <Row label={t('payments.fields.amount')}>
            <span className="tabular font-semibold">{f.money(p.amount, p.currency)}</span>
          </Row>
          <Row label={t('payments.fields.method')}>{t(`paymentMethod.${p.method}`)}</Row>
          <Row label={t('payments.fields.reference')}>{p.reference ?? '—'}</Row>
          <Row label={t('payments.fields.receivedAt')}>
            <span className="tabular">{f.dateTime(p.receivedAt)}</span>
          </Row>
          <Row label={t('payments.fields.allocated')}>
            <span className="tabular">{f.money(p.allocated, p.currency)}</span>
          </Row>
          <Row label={t('payments.fields.unapplied')}>
            <span className="tabular">{f.money(p.unapplied, p.currency)}</span>
          </Row>
          <Row label={t('payments.fields.recordedAt')}>
            <span className="tabular">{f.dateTime(p.createdAt)}</span>
          </Row>
        </dl>
        {p.notes && (
          <div className="text-sm">
            <p className="text-muted-foreground mb-1">{t('payments.fields.notes')}</p>
            <p className="whitespace-pre-line">{p.notes}</p>
          </div>
        )}
        {p.status === 'VOID' && (
          <div className="bg-destructive/5 border-destructive/30 rounded-lg border p-3 text-sm">
            <p className="font-medium">
              {t('payments.voidedOn', { date: f.dateTime(p.voidedAt) })}
            </p>
            {p.voidReason && <p className="text-muted-foreground mt-1">{p.voidReason}</p>}
          </div>
        )}
        <Separator />
        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">{t('payments.allocations')}</h3>
          {p.allocations.length ? (
            <ul className="divide-y rounded-lg border text-sm">
              {p.allocations.map((a) => (
                <li key={a.invoiceId} className="flex items-center justify-between px-3 py-2">
                  {can('invoices.view') ? (
                    <Link
                      to={`/invoices/${a.invoiceId}`}
                      className="text-primary font-medium hover:underline"
                    >
                      {a.invoiceNumber ?? t('invoices.draft')}
                    </Link>
                  ) : (
                    <span className="font-medium">{a.invoiceNumber ?? t('invoices.draft')}</span>
                  )}
                  <span className="tabular">{f.money(a.amount, p.currency)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{t('payments.noAllocations')}</p>
          )}
        </section>
        {canAllocate && allocating && (
          <section className="grid gap-3">
            <h3 className="text-sm font-semibold">{t('payments.applyCredit')}</h3>
            <AllocationEditor
              invoices={invoices}
              values={allocations}
              onChange={setAllocations}
              availableMinor={unappliedMinor}
              currency={p.currency}
              loading={openInvoices.isPending}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setAllocating(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                disabled={!check.ok || check.allocations.length === 0}
                loading={allocate.isPending}
                onClick={() => allocate.mutate({ allocations: check.allocations })}
              >
                {t('payments.applySubmit')}
              </Button>
            </div>
          </section>
        )}
      </SheetBody>
      <SheetFooter>
        <Button variant="outline" loading={receipt.isPending} onClick={() => receipt.mutate()}>
          <DownloadIcon /> {t('payments.downloadReceipt')}
        </Button>
        {canAllocate && !allocating && (
          <Button variant="outline" onClick={() => setAllocating(true)}>
            {t('payments.applyCredit')}
          </Button>
        )}
        {can('payments.approve') && p.status === 'RECORDED' && (
          <Button
            variant="ghost"
            className="text-destructive ml-auto"
            onClick={() => setVoidOpen(true)}
          >
            <BanIcon /> {t('payments.void')}
          </Button>
        )}
      </SheetFooter>
      <p className="text-muted-foreground px-6 pb-4 text-xs">{t('payments.receiptDisclaimer')}</p>
      <ReasonDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={t('payments.voidTitle', { number: p.receiptNumber })}
        description={t('payments.voidDescription')}
        confirmLabel={t('payments.void')}
        onConfirm={async (reason) => {
          await api(`/payments/${paymentId}/void`, { method: 'POST', body: { reason } });
          invalidateOperations(qc);
          toast.success(t('payments.voided', { number: p.receiptNumber }));
        }}
      />
    </>
  );
}
