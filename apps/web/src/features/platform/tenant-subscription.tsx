/** Subscription & payments tab of a workspace in the platform console. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  SUBSCRIPTION_PAYMENT_METHODS,
  currencyCodeSchema,
  moneySchema,
  type PlatformPaymentDto,
  type PlatformSubscriptionDto,
  type PlatformTenantDetail,
  type SubscriptionPaymentInput,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BanIcon, CalendarPlusIcon, ReceiptIcon, RepeatIcon, XCircleIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { EmptyState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import {
  AccessBadge,
  DetailRow,
  ReasonDialog,
  Section,
  SubscriptionStatusBadge,
  dateInputToIso,
  localInputToIso,
  showPlatformError,
  toDateInput,
  toLocalInput,
} from './platform-ui';
import { usePlans } from './tenants-page';

interface SubscriptionState {
  subscription: PlatformSubscriptionDto | null;
  history: PlatformSubscriptionDto[];
  payments: PlatformPaymentDto[];
}

/** Applies a subscription change to the cached workspace (no second, audited read). */
function useSubscriptionMutation<TBody>(tenantId: string, path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) =>
      platformApi<SubscriptionState>(`/subscriptions/${tenantId}${path}`, {
        method: 'POST',
        body,
      }),
    onSuccess: (res) => {
      qc.setQueryData<PlatformTenantDetail>(['platform', 'tenant', tenantId], (prev) =>
        prev
          ? {
              ...prev,
              subscription: res.subscription,
              subscriptionHistory: res.history,
              payments: res.payments,
            }
          : prev,
      );
      void qc.invalidateQueries({ queryKey: ['platform', 'tenants'] });
      void qc.invalidateQueries({ queryKey: ['platform', 'revenue'] });
      void qc.invalidateQueries({ queryKey: ['platform', 'tenant', tenantId, 'audit'] });
    },
  });
}

function addMonths(d: Date, months: number): Date {
  const r = new Date(d);
  r.setMonth(r.getMonth() + months);
  return r;
}

const paymentFormSchema = z
  .object({
    amount: moneySchema.refine((v) => Number(v) > 0, 'Must be more than 0'),
    currency: currencyCodeSchema,
    method: z.enum(SUBSCRIPTION_PAYMENT_METHODS),
    reference: z.string().trim().max(80),
    paidAt: z.string().min(1, 'Required'),
    periodStart: z.string().min(1, 'Required'),
    periodEnd: z.string().min(1, 'Required'),
    notes: z.string().trim().max(500),
  })
  .superRefine((v, ctx) => {
    if (v.periodStart && v.periodEnd && v.periodEnd <= v.periodStart)
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: 'The period must end after it starts',
      });
  });
type PaymentForm = z.input<typeof paymentFormSchema>;

function RecordPaymentDialog({
  tenantId,
  subscription,
  open,
  onClose,
}: {
  tenantId: string;
  subscription: PlatformSubscriptionDto | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const record = useSubscriptionMutation<SubscriptionPaymentInput>(tenantId, '/payments');
  const form = useForm<PaymentForm>({ resolver: zodResolver(paymentFormSchema) });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (!open) return;
    const now = new Date();
    // A renewal continues where the current period ends (or today, if that is already past).
    const end = subscription?.currentPeriodEnd ? new Date(subscription.currentPeriodEnd) : null;
    const start =
      subscription?.status !== 'CANCELLED' &&
      subscription?.status !== 'TRIALING' &&
      end &&
      end > now
        ? end
        : now;
    form.reset({
      amount: subscription?.plan.monthlyPrice ?? '',
      currency: subscription?.plan.currency ?? '',
      method: 'BANK_TRANSFER',
      reference: '',
      paidAt: toLocalInput(now),
      periodStart: toDateInput(start),
      periodEnd: toDateInput(addMonths(start, 1)),
      notes: '',
    });
  }, [open, subscription, form]);

  const submit = form.handleSubmit((v) =>
    record.mutate(
      {
        amount: v.amount,
        currency: v.currency,
        method: v.method,
        reference: v.reference || null,
        notes: v.notes || null,
        paidAt: localInputToIso(v.paidAt),
        periodStart: dateInputToIso(v.periodStart),
        periodEnd: dateInputToIso(v.periodEnd),
        version: subscription?.version ?? 1,
      },
      {
        onSuccess: () => {
          toast.success(t('platform.subscription.paymentRecorded'));
          onClose();
        },
        onError: (err) => showPlatformError(err, form),
      },
    ),
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !record.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('platform.subscription.recordPayment')}</DialogTitle>
          <DialogDescription>
            {t('platform.subscription.recordPaymentDescription')}
          </DialogDescription>
        </DialogHeader>
        <form id="platform-payment" noValidate className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
            <Field
              label={t('platform.payment.amount')}
              htmlFor="pay-amount"
              error={errors.amount?.message}
              required
            >
              <Input inputMode="decimal" {...form.register('amount')} />
            </Field>
            <Field
              label={t('platform.payment.currency')}
              htmlFor="pay-currency"
              error={errors.currency?.message}
              required
            >
              <Input maxLength={3} className="uppercase" {...form.register('currency')} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('platform.payment.method')} htmlFor="pay-method" required>
              {(control) => (
                <Controller
                  control={form.control}
                  name="method"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SUBSCRIPTION_PAYMENT_METHODS.map((m) => (
                          <SelectItem key={m} value={m}>
                            {t(`billing.method.${m}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('platform.payment.reference')}
              htmlFor="pay-reference"
              error={errors.reference?.message}
            >
              <Input maxLength={80} {...form.register('reference')} />
            </Field>
          </div>
          <Field
            label={t('platform.payment.paidAt')}
            htmlFor="pay-paid-at"
            error={errors.paidAt?.message}
            required
          >
            <Input type="datetime-local" {...form.register('paidAt')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('platform.payment.periodStart')}
              htmlFor="pay-start"
              error={errors.periodStart?.message}
              required
            >
              <Input type="date" {...form.register('periodStart')} />
            </Field>
            <Field
              label={t('platform.payment.periodEnd')}
              htmlFor="pay-end"
              error={errors.periodEnd?.message}
              required
            >
              <Input type="date" {...form.register('periodEnd')} />
            </Field>
          </div>
          <Field
            label={t('platform.payment.notes')}
            htmlFor="pay-notes"
            error={errors.notes?.message}
          >
            <Textarea rows={2} maxLength={500} {...form.register('notes')} />
          </Field>
          <p className="text-muted-foreground text-xs">
            {t('platform.subscription.paymentImmutable')}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={record.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-payment" loading={record.isPending}>
            {t('platform.subscription.recordPayment')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChangePlanDialog({
  tenantId,
  subscription,
  open,
  onClose,
}: {
  tenantId: string;
  subscription: PlatformSubscriptionDto;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const plans = usePlans(open);
  const change = useSubscriptionMutation<{ planCode: string; version: number }>(tenantId, '/plan');
  const [planCode, setPlanCode] = React.useState(subscription.plan.code);
  React.useEffect(() => {
    if (open) setPlanCode(subscription.plan.code);
  }, [open, subscription.plan.code]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !change.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('platform.subscription.changePlan')}</DialogTitle>
          <DialogDescription>{t('platform.subscription.changePlanDescription')}</DialogDescription>
        </DialogHeader>
        <Field label={t('platform.tenants.plan')} htmlFor="change-plan">
          {(control) => (
            <Select value={planCode} onValueChange={setPlanCode}>
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {plans.data
                  ?.filter((p) => p.isActive || p.code === subscription.plan.code)
                  .map((p) => (
                    <SelectItem key={p.code} value={p.code}>
                      {p.name} · {f.money(p.monthlyPrice, p.currency)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={change.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={change.isPending}
            disabled={planCode === subscription.plan.code}
            onClick={() =>
              change.mutate(
                { planCode, version: subscription.version },
                {
                  onSuccess: () => {
                    toast.success(t('platform.subscription.planChanged'));
                    onClose();
                  },
                  onError: (err) => showPlatformError(err),
                },
              )
            }
          >
            {t('platform.subscription.changePlan')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const extendSchema = z.object({ days: z.number().int().min(1).max(90) });

function ExtendTrialDialog({
  tenantId,
  subscription,
  open,
  onClose,
}: {
  tenantId: string;
  subscription: PlatformSubscriptionDto;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const extend = useSubscriptionMutation<{ days: number; version: number }>(
    tenantId,
    '/extend-trial',
  );
  const form = useForm<z.infer<typeof extendSchema>>({
    resolver: zodResolver(extendSchema),
    defaultValues: { days: 7 },
  });
  React.useEffect(() => {
    if (open) form.reset({ days: 7 });
  }, [open, form]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !extend.isPending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('platform.subscription.extendTrial')}</DialogTitle>
          <DialogDescription>{t('platform.subscription.extendTrialDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="platform-extend"
          noValidate
          onSubmit={form.handleSubmit(({ days }) =>
            extend.mutate(
              { days, version: subscription.version },
              {
                onSuccess: () => {
                  toast.success(t('platform.subscription.trialExtended'));
                  onClose();
                },
                onError: (err) => showPlatformError(err, form),
              },
            ),
          )}
        >
          <Field
            label={t('platform.subscription.days')}
            htmlFor="extend-days"
            error={form.formState.errors.days?.message}
            required
          >
            <Input
              type="number"
              min={1}
              max={90}
              {...form.register('days', { valueAsNumber: true })}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={extend.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-extend" loading={extend.isPending}>
            {t('platform.subscription.extendTrial')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SubscriptionTab({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = usePlatformAuth();
  const manage = can('subscriptions.manage');
  const sub = tenant.subscription;
  const [dialog, setDialog] = React.useState<'payment' | 'plan' | 'extend' | 'cancel' | null>(null);
  const [voiding, setVoiding] = React.useState<PlatformPaymentDto | null>(null);
  const cancel = useSubscriptionMutation<{ reason: string; version: number }>(tenant.id, '/cancel');
  const voidPayment = useSubscriptionMutation<{ reason: string; version: number }>(
    tenant.id,
    voiding ? `/payments/${voiding.id}/void` : '/payments',
  );
  const live = sub && sub.status !== 'CANCELLED';
  const canExtend =
    sub &&
    (sub.status === 'TRIALING' || (sub.status === 'EXPIRED' && tenant.payments.length === 0));

  return (
    <div className="grid gap-4">
      <Section
        title={t('platform.subscription.current')}
        actions={
          manage && (
            <>
              <Button size="sm" onClick={() => setDialog('payment')}>
                <ReceiptIcon /> {t('platform.subscription.recordPayment')}
              </Button>
              {live && (
                <Button size="sm" variant="outline" onClick={() => setDialog('plan')}>
                  <RepeatIcon /> {t('platform.subscription.changePlan')}
                </Button>
              )}
              {canExtend && (
                <Button size="sm" variant="outline" onClick={() => setDialog('extend')}>
                  <CalendarPlusIcon /> {t('platform.subscription.extendTrial')}
                </Button>
              )}
              {live && (
                <Button size="sm" variant="outline" onClick={() => setDialog('cancel')}>
                  <BanIcon /> {t('platform.subscription.cancel')}
                </Button>
              )}
            </>
          )
        }
      >
        {sub ? (
          <dl>
            <DetailRow label={t('platform.tenants.status')}>
              <span className="flex flex-wrap items-center gap-1.5">
                <SubscriptionStatusBadge status={sub.status} />
                <AccessBadge access={sub.access} />
              </span>
            </DetailRow>
            <DetailRow label={t('platform.tenants.plan')}>
              {sub.plan.name} · {f.money(sub.plan.monthlyPrice, sub.plan.currency)}
              {t('platform.perMonth')}
            </DetailRow>
            {sub.trialEndsAt && (
              <DetailRow label={t('platform.subscription.trialEnds')}>
                {f.dateTime(sub.trialEndsAt)}
              </DetailRow>
            )}
            {sub.currentPeriodEnd && sub.status !== 'TRIALING' && (
              <DetailRow label={t('platform.subscription.period')}>
                {f.date(sub.currentPeriodStart)} – {f.date(sub.currentPeriodEnd)}
              </DetailRow>
            )}
            {sub.pastDueAt && (
              <DetailRow label={t('platform.subscription.pastDueSince')}>
                {f.dateTime(sub.pastDueAt)}
              </DetailRow>
            )}
            {sub.cancelledAt && (
              <DetailRow label={t('platform.subscription.cancelledAt')}>
                {f.dateTime(sub.cancelledAt)}
              </DetailRow>
            )}
            {sub.notes && <DetailRow label={t('platform.payment.notes')}>{sub.notes}</DetailRow>}
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">{t('platform.subscription.none')}</p>
        )}
      </Section>

      <Section
        title={t('platform.subscription.payments')}
        description={t('platform.subscription.paymentsDescription')}
      >
        {tenant.payments.length === 0 ? (
          <EmptyState icon={ReceiptIcon} title={t('platform.subscription.noPayments')} />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('platform.payment.paidAt')}</TableHead>
                  <TableHead>{t('platform.payment.amount')}</TableHead>
                  <TableHead>{t('platform.subscription.period')}</TableHead>
                  <TableHead>{t('platform.payment.method')}</TableHead>
                  <TableHead>{t('platform.payment.recordedBy')}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t('common.moreActions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tenant.payments.map((p) => (
                  <TableRow key={p.id} className={p.voidedAt ? 'opacity-70' : undefined}>
                    <TableCell className="text-xs">{f.dateTime(p.paidAt)}</TableCell>
                    <TableCell>
                      <div className={p.voidedAt ? 'tabular line-through' : 'tabular font-medium'}>
                        {f.money(p.amount, p.currency)}
                      </div>
                      {p.voidedAt && (
                        <div className="mt-0.5 grid gap-0.5">
                          <Badge variant="destructive">{t('platform.payment.voided')}</Badge>
                          <span className="text-muted-foreground text-xs">
                            {t('platform.payment.voidedBy', {
                              name: p.voidedBy?.name ?? t('platform.unknown'),
                              time: f.dateTime(p.voidedAt),
                            })}
                            {p.voidReason ? ` — ${p.voidReason}` : ''}
                          </span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {f.date(p.periodStart)} – {f.date(p.periodEnd)}
                      <div className="text-muted-foreground">{p.plan.name}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {t(`billing.method.${p.method}`)}
                      {p.reference && (
                        <div className="text-muted-foreground font-mono">{p.reference}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">{p.recordedBy?.name ?? '—'}</TableCell>
                    <TableCell className="text-right">
                      {manage && !p.voidedAt && sub && (
                        <Button size="sm" variant="ghost" onClick={() => setVoiding(p)}>
                          <XCircleIcon /> {t('platform.payment.void')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      {tenant.subscriptionHistory.length > 0 && (
        <Section title={t('platform.subscription.history')}>
          <ul className="grid gap-2 text-sm">
            {tenant.subscriptionHistory.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-2">
                <SubscriptionStatusBadge status={h.status} />
                <span>{h.plan.name}</span>
                <span className="text-muted-foreground text-xs">
                  {t('platform.subscription.startedOn', { date: f.date(h.createdAt) })}
                  {h.cancelledAt &&
                    ` · ${t('platform.subscription.cancelledOn', { date: f.date(h.cancelledAt) })}`}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <RecordPaymentDialog
        tenantId={tenant.id}
        subscription={sub}
        open={dialog === 'payment'}
        onClose={() => setDialog(null)}
      />
      {sub && (
        <>
          <ChangePlanDialog
            tenantId={tenant.id}
            subscription={sub}
            open={dialog === 'plan'}
            onClose={() => setDialog(null)}
          />
          <ExtendTrialDialog
            tenantId={tenant.id}
            subscription={sub}
            open={dialog === 'extend'}
            onClose={() => setDialog(null)}
          />
          <ReasonDialog
            open={dialog === 'cancel'}
            onClose={() => setDialog(null)}
            title={t('platform.subscription.cancelTitle')}
            description={t('platform.subscription.cancelDescription')}
            confirmLabel={t('platform.subscription.cancel')}
            destructive
            onSubmit={async (reason) => {
              await cancel.mutateAsync({ reason, version: sub.version });
              toast.success(t('platform.subscription.cancelled'));
            }}
          />
          <ReasonDialog
            open={Boolean(voiding)}
            onClose={() => setVoiding(null)}
            title={t('platform.payment.voidTitle')}
            description={
              voiding
                ? t('platform.payment.voidDescription', {
                    amount: f.money(voiding.amount, voiding.currency),
                    date: f.date(voiding.paidAt),
                  })
                : undefined
            }
            confirmLabel={t('platform.payment.void')}
            destructive
            onSubmit={async (reason) => {
              // The version is that of the subscription the payment belongs to.
              const owner = [sub, ...tenant.subscriptionHistory].find(
                (x) => x.id === voiding?.subscriptionId,
              );
              await voidPayment.mutateAsync({ reason, version: owner?.version ?? sub.version });
              toast.success(t('platform.payment.voidedToast'));
            }}
          />
        </>
      )}
    </div>
  );
}
