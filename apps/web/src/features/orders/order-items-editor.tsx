import type { LinenCategoryDto, PriceQuoteDto, ServiceDto } from '@linenflow/shared';
import { AlertTriangleIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import {
  Controller,
  useFieldArray,
  useWatch,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';
import { emptyItem, linePrice, type ItemsForm } from './order-items';
import { localizeMessage } from '@/lib/messages';

/** Editable list of order lines with a live price preview. */
export function OrderItemsEditor({
  control,
  register,
  errors,
  services,
  categories,
  quote,
  isExpress,
  currency,
  lockedIds,
}: {
  control: Control<ItemsForm>;
  register: UseFormRegister<ItemsForm>;
  errors: FieldErrors<ItemsForm> | undefined;
  services: ServiceDto[];
  categories: LinenCategoryDto[];
  quote: PriceQuoteDto | undefined;
  isExpress: boolean;
  currency: string | undefined;
  /** Lines that already hold counts: they can be changed but not removed. */
  lockedIds?: Set<string>;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { fields, append, remove } = useFieldArray({ control, name: 'items', keyName: 'key' });
  const rows = useWatch({ control, name: 'items' }) ?? [];
  const priced = rows.map((r) => linePrice(r, quote, categories, isExpress));
  const total = priced.reduce((sum, p) => sum + (p?.estimate ?? 0), 0);
  const missing = quote
    ? rows.filter((r, i) => r.serviceId && r.linenCategoryId && !priced[i]).length
    : 0;
  const money = (v: number) => (currency ? f.money(v, currency) : f.number(v));

  return (
    <div className="grid gap-3">
      <div className="text-muted-foreground hidden grid-cols-[1.3fr_1.3fr_0.6fr_0.7fr_0.9fr_auto] gap-2 px-1 text-xs font-medium md:grid">
        <span>{t('orders.fields.service')}</span>
        <span>{t('orders.fields.category')}</span>
        <span>{t('orders.fields.quantity')}</span>
        <span>{t('orders.fields.weight')}</span>
        <span className="text-right">{t('orders.fields.estimate')}</span>
        <span className="w-9" />
      </div>
      <ul className="grid gap-3 md:gap-2">
        {fields.map((field, index) => {
          const row = rows[index];
          const price = priced[index];
          const rowErrors = errors?.items?.[index];
          const noPrice = Boolean(quote && row?.serviceId && row?.linenCategoryId && !price);
          const locked = Boolean(row?.id && lockedIds?.has(row.id));
          return (
            <li
              key={field.key}
              className={cn(
                'grid gap-2 rounded-lg border p-3 md:grid-cols-[1.3fr_1.3fr_0.6fr_0.7fr_0.9fr_auto] md:items-start md:border-0 md:p-0',
              )}
            >
              <Controller
                control={control}
                name={`items.${index}.serviceId`}
                render={({ field: c }) => (
                  <Select value={c.value} onValueChange={c.onChange}>
                    <SelectTrigger
                      aria-label={t('orders.fields.service')}
                      aria-invalid={rowErrors?.serviceId ? true : undefined}
                    >
                      <SelectValue placeholder={t('orders.fields.service')} />
                    </SelectTrigger>
                    <SelectContent>
                      {services.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <Controller
                control={control}
                name={`items.${index}.linenCategoryId`}
                render={({ field: c }) => (
                  <Select value={c.value} onValueChange={c.onChange}>
                    <SelectTrigger
                      aria-label={t('orders.fields.category')}
                      aria-invalid={rowErrors?.linenCategoryId ? true : undefined}
                    >
                      <SelectValue placeholder={t('orders.fields.category')} />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((c2) => (
                        <SelectItem key={c2.id} value={c2.id}>
                          {c2.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                aria-label={t('orders.fields.quantity')}
                aria-invalid={rowErrors?.qtyExpected ? true : undefined}
                {...register(`items.${index}.qtyExpected`, { valueAsNumber: true })}
              />
              <Input
                inputMode="decimal"
                placeholder={price?.unit === 'KG' ? t('orders.weightPlaceholder') : '—'}
                aria-label={t('orders.fields.weight')}
                aria-invalid={rowErrors?.weightKg ? true : undefined}
                {...register(`items.${index}.weightKg`, {
                  setValueAs: (v: string | null) => (v ? String(v).trim() || null : null),
                })}
              />
              <div className="flex min-h-9 flex-col justify-center text-right text-sm md:items-end">
                {noPrice ? (
                  <span className="text-destructive inline-flex items-center gap-1 text-xs">
                    <AlertTriangleIcon className="size-3.5" /> {t('orders.noPrice')}
                  </span>
                ) : price ? (
                  <>
                    <span className="tabular font-medium">{money(price.estimate)}</span>
                    <span className="text-muted-foreground text-xs">
                      {money(price.unitPrice)} · {t(`pricingUnit.${price.unit}`)}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('orders.removeItem')}
                disabled={fields.length <= 1 || locked}
                title={locked ? t('orders.itemCounted') : undefined}
                onClick={() => remove(index)}
              >
                <Trash2Icon />
              </Button>
              {(rowErrors?.qtyExpected || rowErrors?.weightKg) && (
                <p className="text-destructive text-xs md:col-span-6">
                  {localizeMessage(
                    rowErrors.qtyExpected?.message ?? rowErrors.weightKg?.message ?? '',
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {errors?.items?.message && (
        <p className="text-destructive text-xs">{localizeMessage(errors.items.message)}</p>
      )}
      {errors?.items?.root?.message && (
        <p className="text-destructive text-xs">{localizeMessage(errors.items.root.message)}</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => append(emptyItem(rows[rows.length - 1]?.serviceId ?? ''))}
          disabled={fields.length >= 100}
        >
          <PlusIcon /> {t('orders.addItem')}
        </Button>
        <div className="text-right">
          <p className="text-muted-foreground text-xs">{t('orders.estimatedTotal')}</p>
          <p className="tabular text-lg font-semibold">{currency ? money(total) : '—'}</p>
        </div>
      </div>
      {missing > 0 && (
        <p
          role="alert"
          className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {t('orders.missingPrices', { count: missing })}
        </p>
      )}
      {!quote?.priceList && quote && (
        <p
          role="alert"
          className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {t('orders.noPriceList')}
        </p>
      )}
    </div>
  );
}
