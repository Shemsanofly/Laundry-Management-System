/** Create or change a recurring invoice schedule: who, how often, from when, and what to bill. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  RECURRING_FREQUENCIES,
  RECURRING_MAX_BACKDATE_DAYS,
  recurringInvoiceInputSchema,
  type RecurringInvoiceDetailDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useBranches } from '@/features/admin-queries';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { opsKeys, todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { localizeMessage } from '@/lib/messages';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { fromMinor, lineAmountMinor } from './money';

type FormValues = z.input<typeof recurringInvoiceInputSchema>;
type LineValues = FormValues['lines'][number];

const EMPTY_LINE: LineValues = { description: '', quantity: '1', unit: 'pcs', unitPrice: '' };

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The first day of next month: a natural start for a new monthly schedule. */
function firstOfNextMonth(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

function FormSkeleton() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-96" />
    </div>
  );
}

export function RecurringInvoiceNewPage() {
  return <RecurringInvoiceForm schedule={null} />;
}

export function RecurringInvoiceEditPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: opsKeys.recurringInvoice(id),
    queryFn: () => api<RecurringInvoiceDetailDto>(`/recurring-invoices/${id}`),
  });
  if (query.isPending) return <FormSkeleton />;
  if (query.isError) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }
  if (query.data.status === 'ENDED') {
    return (
      <Card>
        <CardContent className="grid justify-items-start gap-3">
          <p className="text-sm">{t('recurringInvoices.notEditable')}</p>
          <Button asChild variant="outline" size="sm">
            <Link to={`/recurring-invoices/${id}`}>
              <ArrowLeftIcon /> {t('recurringInvoices.backToSchedule')}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }
  return <RecurringInvoiceForm key={query.data.id} schedule={query.data} />;
}

function RecurringInvoiceForm({ schedule }: { schedule: RecurringInvoiceDetailDto | null }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const earliest = addDays(today, -RECURRING_MAX_BACKDATE_DAYS);
  const branches = useBranches();
  const activeBranches = React.useMemo(
    () => (branches.data ?? []).filter((b) => b.isActive),
    [branches.data],
  );
  const locked = schedule?.started ?? false;
  const [customer, setCustomer] = React.useState<CustomerRef | null>(
    schedule
      ? {
          id: schedule.customer.id,
          code: schedule.customer.code,
          name: schedule.customer.name,
          currency: schedule.currency,
        }
      : null,
  );
  const currency = customer?.currency ?? tenant.settings.defaultCurrency;
  const canAutoIssue = can('invoices.approve');

  const form = useForm<FormValues>({
    resolver: zodResolver(recurringInvoiceInputSchema),
    defaultValues: schedule
      ? {
          customerId: schedule.customer.id,
          branchId: schedule.branch.id,
          name: schedule.name,
          frequency: schedule.frequency,
          startDate: schedule.startDate,
          endDate: schedule.endDate,
          includeOrders: schedule.includeOrders,
          autoIssue: schedule.autoIssue && canAutoIssue,
          notes: schedule.notes ?? '',
          lines: schedule.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity.replace(/\.?0+$/, ''),
            unit: l.unit,
            unitPrice: l.unitPrice.replace(/\.00$/, ''),
          })),
        }
      : {
          customerId: '',
          branchId: '',
          name: '',
          frequency: 'MONTHLY',
          startDate: firstOfNextMonth(today),
          endDate: null,
          includeOrders: true,
          autoIssue: false,
          notes: '',
          lines: [],
        },
  });
  const { errors } = form.formState;
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'lines' });
  const lines = useWatch({ control: form.control, name: 'lines' }) ?? [];
  const fixed = lines.reduce(
    (sum, l) => sum + (lineAmountMinor(l.quantity ?? '', l.unitPrice ?? '') ?? 0),
    0,
  );

  React.useEffect(() => {
    if (!form.getValues('branchId') && activeBranches.length) {
      form.setValue('branchId', activeBranches[0]!.id);
    }
  }, [activeBranches, form]);

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      schedule
        ? api<RecurringInvoiceDetailDto>(`/recurring-invoices/${schedule.id}`, {
            method: 'PUT',
            body: { ...values, endDate: values.endDate || null },
          })
        : api<RecurringInvoiceDetailDto>('/recurring-invoices', {
            method: 'POST',
            body: { ...values, endDate: values.endDate || null },
          }),
    onSuccess: (r) => {
      qc.setQueryData(opsKeys.recurringInvoice(r.id), r);
      void qc.invalidateQueries({ queryKey: opsKeys.recurringInvoices });
      toast.success(schedule ? t('recurringInvoices.saved') : t('recurringInvoices.created'));
      void navigate(`/recurring-invoices/${r.id}`);
    },
    onError: (err) => showApiError(err, form),
  });

  const backTo = schedule ? `/recurring-invoices/${schedule.id}` : '/recurring-invoices';

  return (
    <>
      <PageHeader
        title={schedule ? t('recurringInvoices.editTitle') : t('recurringInvoices.newTitle')}
        description={t('recurringInvoices.formDescription')}
        actions={
          <Button asChild variant="ghost">
            <Link to={backTo}>
              <ArrowLeftIcon /> {t('common.back')}
            </Link>
          </Button>
        }
      />
      <form noValidate className="grid gap-6" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <Card>
          <CardHeader>
            <CardTitle>{t('recurringInvoices.sections.schedule')}</CardTitle>
            {locked && <CardDescription>{t('recurringInvoices.lockedHint')}</CardDescription>}
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('recurringInvoices.fields.name')}
              htmlFor="ri-name"
              error={errors.name?.message}
              hint={t('recurringInvoices.nameHint')}
              required
              className="sm:col-span-2"
            >
              <Input autoComplete="off" {...form.register('name')} />
            </Field>
            <Field
              label={t('invoices.fields.customer')}
              htmlFor="ri-customer"
              error={errors.customerId?.message}
              hint={customer ? t('quotations.currencyHint', { currency }) : undefined}
              required
            >
              {(control) => (
                <CustomerPicker
                  id={control.id}
                  invalid={control['aria-invalid']}
                  describedBy={control['aria-describedby']}
                  disabled={locked}
                  value={customer}
                  onChange={(c) => {
                    setCustomer(c);
                    form.setValue('customerId', c?.id ?? '', {
                      shouldValidate: form.formState.isSubmitted,
                    });
                  }}
                />
              )}
            </Field>
            <Field
              label={t('orders.fields.branch')}
              htmlFor="ri-branch"
              error={errors.branchId?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="branchId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue placeholder={t('orders.pickBranch')} />
                      </SelectTrigger>
                      <SelectContent>
                        {activeBranches.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('recurringInvoices.fields.frequency')}
              htmlFor="ri-frequency"
              error={errors.frequency?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="frequency"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={locked}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RECURRING_FREQUENCIES.map((fr) => (
                          <SelectItem key={fr} value={fr}>
                            {t(`recurringFrequency.${fr}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <div className="hidden sm:block" />
            <Field
              label={t('recurringInvoices.fields.startDate')}
              htmlFor="ri-start"
              error={errors.startDate?.message}
              hint={t('recurringInvoices.startHint')}
              required
            >
              <Input
                type="date"
                min={locked ? undefined : earliest}
                disabled={locked}
                {...form.register('startDate')}
              />
            </Field>
            <Field
              label={t('recurringInvoices.fields.endDate')}
              htmlFor="ri-end"
              error={errors.endDate?.message}
              hint={t('recurringInvoices.endHint')}
            >
              <Input
                type="date"
                {...form.register('endDate', { setValueAs: (v: string) => v || null })}
              />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('recurringInvoices.sections.billing')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Controller
              control={form.control}
              name="includeOrders"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="font-medium">{t('recurringInvoices.includeOrders')}</span>
                    <span className="text-muted-foreground block text-xs">
                      {t('recurringInvoices.includeOrdersHint')}
                    </span>
                  </span>
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                </label>
              )}
            />
            <Controller
              control={form.control}
              name="autoIssue"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="font-medium">{t('recurringInvoices.autoIssue')}</span>
                    <span className="text-muted-foreground block text-xs">
                      {canAutoIssue
                        ? t('recurringInvoices.autoIssueHint')
                        : t('recurringInvoices.autoIssueNeedsPermission')}
                    </span>
                  </span>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={!canAutoIssue}
                  />
                </label>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('recurringInvoices.fixedTitle')}</CardTitle>
            <CardDescription>{t('recurringInvoices.fixedDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {fields.length === 0 && (
              <p className="text-muted-foreground text-sm">{t('recurringInvoices.noFixed')}</p>
            )}
            <ul className="grid gap-3">
              {fields.map((field, index) => (
                <LineRow
                  key={field.id}
                  index={index}
                  form={form}
                  currency={currency}
                  onRemove={() => remove(index)}
                />
              ))}
            </ul>
            {errors.lines?.message && (
              <p className="text-destructive text-xs" role="alert">
                {localizeMessage(errors.lines.message)}
              </p>
            )}
            {errors.lines?.root?.message && (
              <p className="text-destructive text-xs" role="alert">
                {localizeMessage(errors.lines.root.message)}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={fields.length >= 50}
                onClick={() => append({ ...EMPTY_LINE })}
              >
                <PlusIcon /> {t('recurringInvoices.addCharge')}
              </Button>
              <p className="text-sm" aria-live="polite">
                {t('recurringInvoices.fixedSubtotal')}{' '}
                <span className="tabular font-semibold">{f.money(fromMinor(fixed), currency)}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('recurringInvoices.fields.notes')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Field
              label={t('recurringInvoices.notesLabel')}
              htmlFor="ri-notes"
              error={errors.notes?.message}
              hint={t('recurringInvoices.notesHint')}
            >
              <Textarea rows={3} {...form.register('notes')} />
            </Field>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {schedule && (
            <p className="text-muted-foreground mr-auto text-xs">
              {t('recurringInvoices.saveRunsAsYou')}
            </p>
          )}
          <Button asChild variant="outline">
            <Link to={backTo}>{t('common.cancel')}</Link>
          </Button>
          <Button type="submit" loading={save.isPending}>
            {schedule ? t('common.saveChanges') : t('recurringInvoices.create')}
          </Button>
        </div>
      </form>
    </>
  );
}

function LineRow({
  index,
  form,
  currency,
  onRemove,
}: {
  index: number;
  form: UseFormReturn<FormValues>;
  currency: string;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const rowErr = form.formState.errors.lines?.[index];
  const line = useWatch({ control: form.control, name: `lines.${index}` });
  const amount = line ? lineAmountMinor(line.quantity ?? '', line.unitPrice ?? '') : null;
  const prefix = `ri-line-${index}`;
  const firstError =
    rowErr?.description?.message ?? rowErr?.quantity?.message ?? rowErr?.unitPrice?.message;
  return (
    <li className="grid gap-3 rounded-lg border p-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_7rem_7rem_9rem_auto] sm:items-end">
        <div className="grid gap-1.5">
          <label htmlFor={`${prefix}-description`} className="text-xs font-medium">
            {t('invoices.lines.description')}
          </label>
          <Input
            id={`${prefix}-description`}
            autoComplete="off"
            aria-invalid={rowErr?.description ? true : undefined}
            {...form.register(`lines.${index}.description`)}
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${prefix}-quantity`} className="text-xs font-medium">
            {t('invoices.lines.quantity')}
          </label>
          <Input
            id={`${prefix}-quantity`}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={rowErr?.quantity ? true : undefined}
            {...form.register(`lines.${index}.quantity`)}
          />
        </div>
        <Controller
          control={form.control}
          name={`lines.${index}.unit`}
          render={({ field }) => (
            <div className="grid gap-1.5">
              <label htmlFor={`${prefix}-unit`} className="text-xs font-medium">
                {t('quotations.fields.unit')}
              </label>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id={`${prefix}-unit`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pcs">{t('invoices.unitPcs')}</SelectItem>
                  <SelectItem value="kg">{t('invoices.unitKg')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        />
        <div className="grid gap-1.5">
          <label htmlFor={`${prefix}-price`} className="text-xs font-medium">
            {t('quotations.fields.unitPrice', { currency })}
          </label>
          <Input
            id={`${prefix}-price`}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={rowErr?.unitPrice ? true : undefined}
            {...form.register(`lines.${index}.unitPrice`)}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('recurringInvoices.removeCharge', { number: index + 1 })}
          onClick={onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>
      <div className="flex justify-between gap-2 text-sm">
        <span className="text-destructive text-xs" role={firstError ? 'alert' : undefined}>
          {firstError ? localizeMessage(firstError) : null}
        </span>
        <span className="tabular font-medium">
          {amount != null ? f.money(fromMinor(amount), currency) : '—'}
        </span>
      </div>
    </li>
  );
}
