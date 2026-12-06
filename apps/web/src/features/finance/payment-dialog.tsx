import { zodResolver } from '@hookform/resolvers/zod';
import { PAYMENT_METHODS, paymentCreateSchema, type PaymentDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { InfoIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { invalidateOperations } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { checkAllocations, type AllocationValues } from './allocation';
import { AllocationEditor } from './allocation-editor';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { inputAmount, minor, toDateTimeLocal, toMinor } from './money';
import { useOpenInvoices } from './queries';

type FormValues = z.input<typeof paymentCreateSchema>;

/**
 * Records money already received outside LinenFlow (cash, bank transfer, mobile money…).
 * Nothing is charged or transferred. A request key generated when the dialog opens makes a
 * repeated submission return the same payment instead of recording it twice.
 */
export function RecordPaymentDialog({
  open,
  onOpenChange,
  customer,
  invoiceId,
  onRecorded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fixes the customer (e.g. when opened from an invoice). */
  customer?: CustomerRef;
  /** Pre-fills the amount with this invoice's balance and applies it. */
  invoiceId?: string;
  onRecorded?: (payment: PaymentDto) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('payments.record')}</DialogTitle>
          <DialogDescription>{t('payments.recordDescription')}</DialogDescription>
        </DialogHeader>
        {open && (
          <PaymentForm
            customer={customer}
            invoiceId={invoiceId}
            onCancel={() => onOpenChange(false)}
            onRecorded={(p) => {
              onOpenChange(false);
              onRecorded?.(p);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({
  customer: fixedCustomer,
  invoiceId,
  onCancel,
  onRecorded,
}: {
  customer?: CustomerRef;
  invoiceId?: string;
  onCancel: () => void;
  onRecorded: (payment: PaymentDto) => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  // One key per dialog session: retries after a timeout or a double click are safe.
  const [idempotencyKey] = React.useState(() => crypto.randomUUID());
  const [customer, setCustomer] = React.useState<CustomerRef | null>(fixedCustomer ?? null);
  const [allocations, setAllocations] = React.useState<AllocationValues>({});
  const [showAllocationErrors, setShowAllocationErrors] = React.useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(paymentCreateSchema),
    defaultValues: {
      customerId: fixedCustomer?.id ?? '',
      amount: '',
      method: 'BANK_TRANSFER',
      reference: '',
      receivedAt: new Date().toISOString(),
      notes: '',
      idempotencyKey,
      allocations: [],
    },
  });
  const { errors } = form.formState;
  const amount = form.watch('amount');
  const amountMinor = toMinor(amount ?? '');

  const openInvoices = useOpenInvoices(customer?.id);
  const invoices = openInvoices.data ?? [];

  // Opened from an invoice: suggest paying its balance in full.
  const prefilled = React.useRef(false);
  React.useEffect(() => {
    if (prefilled.current || !invoiceId || !openInvoices.data) return;
    prefilled.current = true;
    const inv = openInvoices.data.find((i) => i.id === invoiceId);
    if (!inv) return;
    const value = inputAmount(minor(inv.balance));
    form.setValue('amount', value, { shouldValidate: true });
    setAllocations({ [inv.id]: value });
  }, [invoiceId, openInvoices.data, form]);

  const record = useMutation({
    mutationFn: (body: FormValues) => api<PaymentDto>('/payments', { method: 'POST', body }),
    onSuccess: (p) => {
      invalidateOperations(qc);
      toast.success(t('payments.recorded', { number: p.receiptNumber }));
      onRecorded(p);
    },
    onError: (err) => showApiError(err, form),
  });

  const submit = form.handleSubmit((values) => {
    const check = checkAllocations(allocations, invoices, toMinor(values.amount));
    if (!check.ok) {
      setShowAllocationErrors(true);
      return;
    }
    record.mutate({ ...values, allocations: check.allocations });
  });

  const allocationCheck = checkAllocations(allocations, invoices, amountMinor);

  return (
    <>
      <form id="payment-create" className="grid gap-4" noValidate onSubmit={submit}>
        <div className="bg-muted/50 text-muted-foreground flex gap-2 rounded-lg border px-3 py-2 text-xs">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{t('payments.manualNotice')}</span>
        </div>
        <Field
          label={t('payments.fields.customer')}
          htmlFor="pay-customer"
          error={errors.customerId?.message}
          required
        >
          {(control) => (
            <CustomerPicker
              id={control.id}
              invalid={control['aria-invalid']}
              describedBy={control['aria-describedby']}
              value={customer}
              disabled={Boolean(fixedCustomer)}
              onChange={(c) => {
                setCustomer(c);
                setAllocations({});
                form.setValue('customerId', c?.id ?? '', { shouldValidate: true });
              }}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={
              customer
                ? t('payments.fields.amountIn', { currency: customer.currency })
                : t('payments.fields.amount')
            }
            htmlFor="pay-amount"
            error={errors.amount?.message}
            required
          >
            <Input inputMode="decimal" className="tabular" {...form.register('amount')} />
          </Field>
          <Field label={t('payments.fields.method')} htmlFor="pay-method" required>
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
                      {PAYMENT_METHODS.map((m) => (
                        <SelectItem key={m} value={m}>
                          {t(`paymentMethod.${m}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field
            label={t('payments.fields.reference')}
            htmlFor="pay-reference"
            error={errors.reference?.message}
            hint={t('payments.referenceHint')}
          >
            <Input autoComplete="off" {...form.register('reference')} />
          </Field>
          <Field
            label={t('payments.fields.receivedAt')}
            htmlFor="pay-received"
            error={errors.receivedAt?.message}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="receivedAt"
                render={({ field }) => (
                  <Input
                    {...control}
                    type="datetime-local"
                    max={toDateTimeLocal(new Date())}
                    value={field.value ? toDateTimeLocal(new Date(field.value)) : ''}
                    onBlur={field.onBlur}
                    onChange={(e) => {
                      const d = new Date(e.target.value);
                      field.onChange(
                        e.target.value && !Number.isNaN(d.getTime()) ? d.toISOString() : '',
                      );
                    }}
                  />
                )}
              />
            )}
          </Field>
        </div>
        <Field label={t('payments.fields.notes')} htmlFor="pay-notes" error={errors.notes?.message}>
          <Textarea rows={2} {...form.register('notes')} />
        </Field>
        {customer && (
          <div className="grid gap-2">
            <Label>{t('payments.allocations')}</Label>
            <AllocationEditor
              invoices={invoices}
              values={allocations}
              onChange={(v) => {
                setAllocations(v);
                setShowAllocationErrors(false);
              }}
              availableMinor={amountMinor}
              currency={customer.currency}
              loading={openInvoices.isPending}
            />
            {showAllocationErrors && !allocationCheck.ok && (
              <p className="text-destructive text-sm" role="alert">
                {t('payments.fixAllocations')}
              </p>
            )}
          </div>
        )}
        {customer && amountMinor !== null && allocationCheck.ok && (
          <p className="text-muted-foreground text-sm">
            {t('payments.summary', {
              amount: f.money(amount ?? '0', customer.currency),
              count: allocationCheck.allocations.length,
            })}
          </p>
        )}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={record.isPending}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="payment-create" loading={record.isPending}>
          {t('payments.recordSubmit')}
        </Button>
      </DialogFooter>
    </>
  );
}
