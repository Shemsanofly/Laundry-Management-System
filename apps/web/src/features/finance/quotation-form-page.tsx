/** Create or edit a draft quotation: customer, validity, terms and priced lines. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  PRICING_UNITS,
  quotationInputSchema,
  type LinenCategoryDto,
  type PriceQuoteDto,
  type QuotationDefaultsDto,
  type QuotationDetailDto,
  type ServiceDto,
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
import { Textarea } from '@/components/ui/textarea';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { opsKeys, useLinenCategories, useServices } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { localizeMessage } from '@/lib/messages';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { fromMinor, lineAmountMinor, taxMinor } from './money';

type FormValues = z.input<typeof quotationInputSchema>;
type LineValues = FormValues['lines'][number];

const NONE = '__none';
const EMPTY_LINE: LineValues = {
  serviceId: null,
  linenCategoryId: null,
  description: '',
  quantity: '',
  unit: 'PIECE',
  unitPrice: '',
};

/** The workspace's today and VAT rate, from the API (the browser's clock and zone may differ). */
function useQuotationDefaults() {
  return useQuery({
    queryKey: [...opsKeys.quotations, 'defaults'],
    queryFn: () => api<QuotationDefaultsDto>('/quotations/defaults'),
    staleTime: 60_000,
  });
}

function FormSkeleton() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-96" />
    </div>
  );
}

export function QuotationNewPage() {
  const defaults = useQuotationDefaults();
  if (defaults.isPending) return <FormSkeleton />;
  if (defaults.isError) {
    return (
      <Card>
        <ErrorState error={defaults.error} onRetry={() => void defaults.refetch()} />
      </Card>
    );
  }
  return <QuotationForm quotation={null} defaults={defaults.data} />;
}

export function QuotationEditPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const defaults = useQuotationDefaults();
  const query = useQuery({
    queryKey: opsKeys.quotation(id),
    queryFn: () => api<QuotationDetailDto>(`/quotations/${id}`),
  });
  if (defaults.isError) {
    return (
      <Card>
        <ErrorState error={defaults.error} onRetry={() => void defaults.refetch()} />
      </Card>
    );
  }
  if (query.isPending || defaults.isPending) {
    return <FormSkeleton />;
  }
  if (query.isError) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }
  if (query.data.status !== 'DRAFT') {
    return (
      <Card>
        <CardContent className="grid justify-items-start gap-3">
          <p className="text-sm">{t('quotations.notEditable')}</p>
          <Button asChild variant="outline" size="sm">
            <Link to={`/quotations/${id}`}>
              <ArrowLeftIcon /> {t('quotations.backToQuotation')}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }
  return <QuotationForm key={query.data.id} quotation={query.data} defaults={defaults.data} />;
}

function QuotationForm({
  quotation,
  defaults,
}: {
  quotation: QuotationDetailDto | null;
  defaults: QuotationDefaultsDto;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { canAny } = useAuth();
  const { tenant } = useSession();
  const { today, vatRatePct: vatRate } = defaults;
  const services = useServices();
  const categories = useLinenCategories();
  const [customer, setCustomer] = React.useState<CustomerRef | null>(
    quotation
      ? {
          id: quotation.customer.id,
          code: quotation.customer.code,
          name: quotation.customer.name,
          currency: quotation.customerCurrency,
        }
      : null,
  );
  const currency = customer?.currency ?? tenant.settings.defaultCurrency;
  const canQuote = canAny(['pricing.view', 'orders.create', 'orders.edit']);
  const prices = useQuery({
    queryKey: [...opsKeys.priceLists, 'quote', customer?.id],
    queryFn: () =>
      api<PriceQuoteDto>('/price-lists/quote', { query: { customerId: customer!.id } }),
    enabled: Boolean(customer) && canQuote,
  });

  const form = useForm<FormValues>({
    resolver: zodResolver(quotationInputSchema),
    defaultValues: quotation
      ? {
          customerId: quotation.customer.id,
          title: quotation.title,
          validUntil: quotation.validUntil < today ? defaults.validUntil : quotation.validUntil,
          notes: quotation.notes ?? '',
          lines: quotation.lines.map((l) => ({
            serviceId: l.service?.id ?? null,
            linenCategoryId: l.linenCategory?.id ?? null,
            description: l.description,
            quantity: l.quantity.replace(/\.?0+$/, ''),
            unit: l.unit,
            unitPrice: l.unitPrice.replace(/\.00$/, ''),
          })),
        }
      : {
          customerId: '',
          title: '',
          validUntil: defaults.validUntil,
          notes: '',
          lines: [{ ...EMPTY_LINE }],
        },
  });
  const { errors } = form.formState;
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'lines' });
  const lines = useWatch({ control: form.control, name: 'lines' }) ?? [];
  const subtotal = lines.reduce(
    (sum, l) => sum + (lineAmountMinor(l.quantity ?? '', l.unitPrice ?? '') ?? 0),
    0,
  );
  const tax = taxMinor(subtotal, vatRate);

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      quotation
        ? api<QuotationDetailDto>(`/quotations/${quotation.id}`, { method: 'PUT', body: values })
        : api<QuotationDetailDto>('/quotations', { method: 'POST', body: values }),
    onSuccess: (q) => {
      qc.setQueryData(opsKeys.quotation(q.id), q);
      void qc.invalidateQueries({ queryKey: opsKeys.quotations });
      toast.success(quotation ? t('quotations.saved') : t('quotations.created'));
      void navigate(`/quotations/${q.id}`);
    },
    onError: (err) => showApiError(err, form),
  });

  const backTo = quotation ? `/quotations/${quotation.id}` : '/quotations';

  return (
    <>
      <PageHeader
        title={quotation ? t('quotations.editTitle') : t('quotations.newTitle')}
        description={t('quotations.formDescription')}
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
            <CardTitle>{t('quotations.sections.details')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('invoices.fields.customer')}
              htmlFor="q-customer"
              error={errors.customerId?.message}
              hint={customer ? t('quotations.currencyHint', { currency }) : undefined}
              required
            >
              {(control) => (
                <CustomerPicker
                  id={control.id}
                  invalid={control['aria-invalid']}
                  describedBy={control['aria-describedby']}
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
              label={t('quotations.fields.validUntil')}
              htmlFor="q-valid"
              error={errors.validUntil?.message}
              required
            >
              <Input type="date" min={today} {...form.register('validUntil')} />
            </Field>
            <Field
              label={t('quotations.fields.title')}
              htmlFor="q-title"
              error={errors.title?.message}
              hint={t('quotations.titleHint')}
              required
              className="sm:col-span-2"
            >
              <Input autoComplete="off" {...form.register('title')} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('quotations.sections.lines')}</CardTitle>
            <CardDescription>
              {prices.data?.priceList
                ? t('quotations.pricesFrom', { name: prices.data.priceList.name })
                : t('quotations.linesDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <ul className="grid gap-3">
              {fields.map((field, index) => (
                <QuotationLineRow
                  key={field.id}
                  index={index}
                  form={form}
                  services={services.data?.filter((s) => s.isActive) ?? []}
                  categories={categories.data?.filter((c) => c.isActive) ?? []}
                  prices={prices.data}
                  currency={currency}
                  canRemove={fields.length > 1}
                  onRemove={() => remove(index)}
                />
              ))}
            </ul>
            {errors.lines?.message && (
              <p className="text-destructive text-xs">{localizeMessage(errors.lines.message)}</p>
            )}
            {errors.lines?.root?.message && (
              <p className="text-destructive text-xs">
                {localizeMessage(errors.lines.root.message)}
              </p>
            )}
            <div className="flex flex-wrap items-start justify-between gap-4 border-t pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={fields.length >= 100}
                onClick={() => append({ ...EMPTY_LINE })}
              >
                <PlusIcon /> {t('quotations.addLine')}
              </Button>
              <dl className="grid min-w-56 grid-cols-2 gap-x-4 gap-y-1 text-sm" aria-live="polite">
                <dt className="text-muted-foreground">{t('invoices.subtotal')}</dt>
                <dd className="tabular text-right">{f.money(fromMinor(subtotal), currency)}</dd>
                {tax > 0 && (
                  <>
                    <dt className="text-muted-foreground">
                      {t('invoices.vat', { rate: Number(vatRate) })}
                    </dt>
                    <dd className="tabular text-right">{f.money(fromMinor(tax), currency)}</dd>
                  </>
                )}
                <dt className="font-semibold">{t('quotations.estimatedTotal')}</dt>
                <dd className="tabular text-right font-semibold">
                  {f.money(fromMinor(subtotal + tax), currency)}
                </dd>
              </dl>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('quotations.sections.terms')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Field
              label={t('quotations.fields.notes')}
              htmlFor="q-notes"
              error={errors.notes?.message}
              hint={t('quotations.notesHint')}
            >
              <Textarea rows={4} {...form.register('notes')} />
            </Field>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-2">
          <Button asChild variant="outline">
            <Link to={backTo}>{t('common.cancel')}</Link>
          </Button>
          <Button type="submit" loading={save.isPending}>
            {quotation ? t('common.saveChanges') : t('quotations.saveDraft')}
          </Button>
        </div>
      </form>
    </>
  );
}

/** One line: an optional service and linen type (which fill in the rest), then the figures. */
function QuotationLineRow({
  index,
  form,
  services,
  categories,
  prices,
  currency,
  canRemove,
  onRemove,
}: {
  index: number;
  form: UseFormReturn<FormValues>;
  services: ServiceDto[];
  categories: LinenCategoryDto[];
  prices: PriceQuoteDto | undefined;
  currency: string;
  canRemove: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const rowErr = form.formState.errors.lines?.[index];
  const line = useWatch({ control: form.control, name: `lines.${index}` });
  const amount = line ? lineAmountMinor(line.quantity ?? '', line.unitPrice ?? '') : null;
  const prefix = `q-line-${index}`;

  /** Once both are chosen, describe the line and take the unit and price the customer has now. */
  const fill = (serviceId: string | null, categoryId: string | null) => {
    if (!serviceId || !categoryId) return;
    const service = services.find((s) => s.id === serviceId);
    const category = categories.find((c) => c.id === categoryId);
    if (!service || !category) return;
    const opts = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    form.setValue(`lines.${index}.description`, `${category.name} · ${service.name}`, opts);
    const item = prices?.items.find(
      (i) => i.serviceId === serviceId && i.linenCategoryId === categoryId,
    );
    form.setValue(`lines.${index}.unit`, item?.unit ?? category.defaultUnit, opts);
    if (item) form.setValue(`lines.${index}.unitPrice`, item.unitPrice.replace(/\.00$/, ''), opts);
  };

  const firstError =
    rowErr?.serviceId?.message ??
    rowErr?.linenCategoryId?.message ??
    rowErr?.description?.message ??
    rowErr?.quantity?.message ??
    rowErr?.unitPrice?.message ??
    rowErr?.message;

  return (
    <li className="grid gap-3 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs font-medium">
          {t('quotations.lineNumber', { number: index + 1 })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('quotations.removeLine', { number: index + 1 })}
          disabled={!canRemove}
          onClick={onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[12rem_12rem_1fr]">
        <Controller
          control={form.control}
          name={`lines.${index}.serviceId`}
          render={({ field }) => (
            <div className="grid gap-1.5">
              <label htmlFor={`${prefix}-service`} className="text-xs font-medium">
                {t('quotations.fields.service')}
              </label>
              <Select
                value={field.value ?? NONE}
                onValueChange={(v) => {
                  const next = v === NONE ? null : v;
                  field.onChange(next);
                  if (!next) form.setValue(`lines.${index}.linenCategoryId`, null);
                  fill(next, form.getValues(`lines.${index}.linenCategoryId`) ?? null);
                }}
              >
                <SelectTrigger
                  id={`${prefix}-service`}
                  aria-invalid={rowErr?.serviceId ? true : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('quotations.customLine')}</SelectItem>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        />
        <Controller
          control={form.control}
          name={`lines.${index}.linenCategoryId`}
          render={({ field }) => (
            <div className="grid gap-1.5">
              <label htmlFor={`${prefix}-category`} className="text-xs font-medium">
                {t('quotations.fields.linenType')}
              </label>
              <Select
                value={field.value ?? NONE}
                disabled={!line?.serviceId}
                onValueChange={(v) => {
                  const next = v === NONE ? null : v;
                  field.onChange(next);
                  fill(form.getValues(`lines.${index}.serviceId`) ?? null, next);
                }}
              >
                <SelectTrigger
                  id={`${prefix}-category`}
                  aria-invalid={rowErr?.linenCategoryId ? true : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('quotations.noLinenType')}</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        />
        <div className="grid gap-1.5 sm:col-span-2 lg:col-span-1">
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
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[8rem_8rem_10rem_1fr]">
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
                  {PRICING_UNITS.map((u) => (
                    <SelectItem key={u} value={u}>
                      {u === 'KG' ? t('invoices.unitKg') : t('invoices.unitPcs')}
                    </SelectItem>
                  ))}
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
        <div className="grid content-end gap-1.5 text-right">
          <span className="text-muted-foreground text-xs">{t('invoices.lines.amount')}</span>
          <span className="tabular flex min-h-9 items-center justify-end text-sm font-medium">
            {amount != null ? f.money(fromMinor(amount), currency) : '—'}
          </span>
        </div>
      </div>
      {firstError && (
        <p className="text-destructive text-xs" role="alert">
          {localizeMessage(firstError)}
        </p>
      )}
    </li>
  );
}
