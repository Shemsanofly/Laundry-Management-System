/** Issues a credit note against an open invoice, with a line editor and a live total. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  creditNoteCreateSchema,
  type CreditNoteDetailDto,
  type InvoiceDetailDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/features/auth/auth-context';
import { invalidateOperations, todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { localizeMessage } from '@/lib/messages';
import { fromMinor, minor, toMinor } from './money';

type FormValues = z.input<typeof creditNoteCreateSchema>;
type Unit = 'pcs' | 'kg';

/** Amount of one line in cents, or null while the line is incomplete. */
function lineMinor(quantity: string, unitPrice: string): number | null {
  const q = Number(quantity);
  const price = toMinor(unitPrice);
  if (!quantity || price === null || !Number.isFinite(q) || q <= 0) return null;
  return Math.round(q * price);
}

const asUnit = (unit: string): Unit => (unit.toLowerCase() === 'kg' ? 'kg' : 'pcs');

export function CreditNoteDialog({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: InvoiceDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        {open && <CreditNoteForm invoice={invoice} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CreditNoteForm({ invoice, onClose }: { invoice: InvoiceDetailDto; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const form = useForm<FormValues>({
    resolver: zodResolver(creditNoteCreateSchema),
    defaultValues: {
      issueDate: today,
      reason: '',
      lines: [{ description: '', quantity: '1', unit: 'pcs', unitPrice: '' }],
    },
  });
  const { errors, isSubmitting } = form.formState;
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'lines' });
  const lines = useWatch({ control: form.control, name: 'lines' }) ?? [];
  const [pick, setPick] = React.useState('');

  // VAT is worked out on the subtotal at the invoice's rate, like the server does.
  const subtotal = lines.reduce((s, l) => s + (lineMinor(l.quantity, l.unitPrice) ?? 0), 0);
  const rate = Number(invoice.vatRatePct);
  const tax = Math.round((subtotal * rate) / 100);
  const total = subtotal + tax;
  const owed = minor(invoice.balance);
  const tooMuch = total > owed;

  const issue = useMutation({
    mutationFn: (body: FormValues) =>
      api<CreditNoteDetailDto>(`/invoices/${invoice.id}/credit-notes`, { method: 'POST', body }),
    onSuccess: (cn) => {
      invalidateOperations(qc);
      toast.success(t('creditNotes.issued', { number: cn.creditNoteNumber }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  const fromInvoiceLine = (id: string) => {
    const l = invoice.lines.find((x) => x.id === id);
    if (!l) return;
    const empty = lines.length === 1 && !lines[0]?.description && !lines[0]?.unitPrice;
    const row = {
      description: l.description.slice(0, 255),
      quantity: '1',
      unit: asUnit(l.unit),
      unitPrice: l.unitPrice,
    };
    if (empty) form.setValue('lines.0', row, { shouldValidate: form.formState.isSubmitted });
    else append(row);
    setPick('');
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t('creditNotes.issueTitle', { number: invoice.invoiceNumber ?? '' })}
        </DialogTitle>
        <DialogDescription>
          {t('creditNotes.issueDescription', { customer: invoice.customer.name })}
        </DialogDescription>
      </DialogHeader>
      <form
        id="credit-note-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => issue.mutate(v))}
      >
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Field
            label={t('creditNotes.fields.issueDate')}
            htmlFor="cn-date"
            error={errors.issueDate?.message}
            required
          >
            <Input
              type="date"
              min={invoice.issueDate ?? undefined}
              max={today}
              {...form.register('issueDate')}
            />
          </Field>
          <Field
            label={t('creditNotes.fields.reason')}
            htmlFor="cn-reason"
            error={errors.reason?.message}
            hint={t('creditNotes.reasonHint')}
            required
          >
            <Textarea rows={2} maxLength={255} {...form.register('reason')} />
          </Field>
        </div>

        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t('creditNotes.lines')}</legend>
          <div className="text-muted-foreground hidden grid-cols-[1fr_6rem_6rem_8rem_7rem_auto] gap-2 px-1 text-xs font-medium sm:grid">
            <span>{t('invoices.lines.description')}</span>
            <span>{t('invoices.lines.quantity')}</span>
            <span>{t('creditNotes.fields.unit')}</span>
            <span>{t('invoices.lines.unitPrice')}</span>
            <span className="text-right">{t('invoices.lines.amount')}</span>
            <span className="w-9" />
          </div>
          <ul className="grid gap-2">
            {fields.map((field, index) => {
              const rowErr = errors.lines?.[index];
              const row = lines[index];
              const amount = row ? lineMinor(row.quantity, row.unitPrice) : null;
              const rowError =
                rowErr?.description?.message ??
                rowErr?.quantity?.message ??
                rowErr?.unitPrice?.message;
              return (
                <li
                  key={field.id}
                  className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_6rem_6rem_8rem_7rem_auto] sm:items-start sm:border-0 sm:p-0"
                >
                  <Input
                    aria-label={t('creditNotes.lineDescription', { n: index + 1 })}
                    aria-invalid={rowErr?.description ? true : undefined}
                    maxLength={255}
                    {...form.register(`lines.${index}.description`)}
                  />
                  <Input
                    aria-label={t('creditNotes.lineQuantity', { n: index + 1 })}
                    aria-invalid={rowErr?.quantity ? true : undefined}
                    inputMode="decimal"
                    className="tabular"
                    {...form.register(`lines.${index}.quantity`)}
                  />
                  <Controller
                    control={form.control}
                    name={`lines.${index}.unit`}
                    render={({ field: c }) => (
                      <Select value={c.value} onValueChange={c.onChange}>
                        <SelectTrigger
                          aria-label={t('creditNotes.lineUnit', { n: index + 1 })}
                          className="w-full"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="pcs">{t('invoices.unitPcs')}</SelectItem>
                          <SelectItem value="kg">{t('invoices.unitKg')}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                  <Input
                    aria-label={t('creditNotes.lineUnitPrice', { n: index + 1 })}
                    aria-invalid={rowErr?.unitPrice ? true : undefined}
                    inputMode="decimal"
                    className="tabular"
                    {...form.register(`lines.${index}.unitPrice`)}
                  />
                  <span className="tabular self-center text-right text-sm">
                    {amount === null ? '—' : f.money(fromMinor(amount), invoice.currency)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={fields.length === 1}
                    onClick={() => remove(index)}
                  >
                    <Trash2Icon />
                    <span className="sr-only">{t('creditNotes.removeLine', { n: index + 1 })}</span>
                  </Button>
                  {rowError && (
                    <p className="text-destructive text-xs sm:col-span-6">
                      {localizeMessage(rowError)}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {errors.lines?.message && (
            <p className="text-destructive text-xs">{localizeMessage(errors.lines.message)}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={fields.length >= 100}
              onClick={() => append({ description: '', quantity: '1', unit: 'pcs', unitPrice: '' })}
            >
              <PlusIcon /> {t('creditNotes.addLine')}
            </Button>
            {invoice.lines.length > 0 && (
              <Select value={pick} onValueChange={fromInvoiceLine}>
                <SelectTrigger
                  className="h-8 max-w-xs"
                  aria-label={t('creditNotes.fromInvoiceLine')}
                >
                  <SelectValue placeholder={t('creditNotes.fromInvoiceLine')} />
                </SelectTrigger>
                <SelectContent>
                  {invoice.lines.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.description} · {f.money(l.unitPrice, invoice.currency)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </fieldset>

        <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{t('invoices.subtotal')}</dt>
          <dd className="tabular text-right">{f.money(fromMinor(subtotal), invoice.currency)}</dd>
          {rate > 0 && (
            <>
              <dt className="text-muted-foreground">{t('invoices.vat', { rate })}</dt>
              <dd className="tabular text-right">{f.money(fromMinor(tax), invoice.currency)}</dd>
            </>
          )}
          <dt className="font-semibold">{t('creditNotes.totalCredit')}</dt>
          <dd className="tabular text-right font-semibold">
            {f.money(fromMinor(total), invoice.currency)}
          </dd>
          <dt className="text-muted-foreground">{t('creditNotes.stillOwed')}</dt>
          <dd className="tabular text-right">{f.money(invoice.balance, invoice.currency)}</dd>
        </dl>
        {tooMuch && (
          <p role="alert" className="text-destructive text-right text-sm">
            {t('creditNotes.tooMuch', { amount: f.money(invoice.balance, invoice.currency) })}
          </p>
        )}
        <p className="text-muted-foreground text-xs">{t('creditNotes.permanentNote')}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" disabled={isSubmitting || issue.isPending} onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          form="credit-note-form"
          loading={issue.isPending}
          disabled={tooMuch || total <= 0}
        >
          {t('creditNotes.issue')}
        </Button>
      </DialogFooter>
    </>
  );
}
