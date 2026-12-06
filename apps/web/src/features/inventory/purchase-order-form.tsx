/** Create or edit a draft purchase order, with a line editor. */
import { zodResolver } from '@hookform/resolvers/zod';
import { purchaseOrderInputSchema, type PurchaseOrderDetailDto } from '@linenflow/shared';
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
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/features/auth/auth-context';
import { todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import {
  BranchSelect,
  ItemCombobox,
  SupplierCombobox,
  type ItemRef,
  type SupplierRef,
} from './common';
import { invKeys, useBranchOptions } from './queries';
import { localizeMessage } from '@/lib/messages';

type FormValues = z.input<typeof purchaseOrderInputSchema>;

export function PurchaseOrderFormDialog({
  open,
  order,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** A draft to edit; omitted to create one. */
  order?: PurchaseOrderDetailDto | null;
  onClose: () => void;
  onSaved?: (po: PurchaseOrderDetailDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        {open && (
          <PurchaseOrderForm
            key={order?.id ?? 'new'}
            order={order ?? null}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Line costs are 4-decimal strings; totals are worked out in ten-thousandths to avoid drift. */
function lineTotal(quantity: string, unitCost: string): number | null {
  const q = Number(quantity);
  const c = Number(unitCost);
  if (!quantity || !unitCost || !Number.isFinite(q) || !Number.isFinite(c)) return null;
  return Math.round(q * c * 100) / 100;
}

function PurchaseOrderForm({
  order,
  onClose,
  onSaved,
}: {
  order: PurchaseOrderDetailDto | null;
  onClose: () => void;
  onSaved?: (po: PurchaseOrderDetailDto) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const f = useFormatters();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const branches = useBranchOptions();
  const singleBranch = branches.data?.length === 1 ? branches.data[0]!.id : '';
  const [supplier, setSupplier] = React.useState<SupplierRef | null>(order?.supplier ?? null);
  const [items, setItems] = React.useState<Record<number, ItemRef>>(() =>
    Object.fromEntries((order?.lines ?? []).map((l, i) => [i, l.item])),
  );
  const nextKey = React.useRef(order?.lines.length ?? 1);
  const [keys, setKeys] = React.useState<number[]>(() =>
    order ? order.lines.map((_, i) => i) : [0],
  );

  const form = useForm<FormValues>({
    resolver: zodResolver(purchaseOrderInputSchema),
    defaultValues: {
      supplierId: order?.supplier.id ?? '',
      branchId: order?.branch.id ?? singleBranch,
      orderDate: order?.orderDate ?? today,
      expectedDate: order?.expectedDate ?? null,
      notes: order?.notes ?? '',
      lines: order
        ? order.lines.map((l) => ({
            itemId: l.item.id,
            quantity: l.quantityOrdered,
            unitCost: l.unitCost,
          }))
        : [{ itemId: '', quantity: '', unitCost: '' }],
    },
  });
  const { errors } = form.formState;
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'lines' });
  const lines = useWatch({ control: form.control, name: 'lines' }) ?? [];
  const total = lines.reduce((sum, l) => sum + (lineTotal(l.quantity, l.unitCost) ?? 0), 0);

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      order
        ? api<PurchaseOrderDetailDto>(`/purchase-orders/${order.id}`, {
            method: 'PATCH',
            body: { ...values, version: order.version },
          })
        : api<PurchaseOrderDetailDto>('/purchase-orders', { method: 'POST', body: values }),
    onSuccess: (po) => {
      void qc.invalidateQueries({ queryKey: invKeys.purchaseOrders });
      qc.setQueryData(invKeys.purchaseOrder(po.id), po);
      toast.success(
        order
          ? t('purchaseOrders.saved', { number: po.poNumber })
          : t('purchaseOrders.created', { number: po.poNumber }),
      );
      onSaved?.(po);
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        toast.error(t('purchaseOrders.versionConflict'));
        void qc.invalidateQueries({ queryKey: invKeys.purchaseOrders });
      } else showApiError(err, form);
    },
  });

  const addLine = () => {
    append({ itemId: '', quantity: '', unitCost: '' });
    setKeys((k) => [...k, nextKey.current++]);
  };
  const removeLine = (index: number) => {
    remove(index);
    setKeys((k) => k.filter((_, i) => i !== index));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {order
            ? t('purchaseOrders.editTitle', { number: order.poNumber })
            : t('purchaseOrders.create')}
        </DialogTitle>
        <DialogDescription>{t('purchaseOrders.formDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="po-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('purchaseOrders.fields.supplier')}
            htmlFor="po-supplier"
            error={errors.supplierId?.message}
            required
          >
            {(control) => (
              <SupplierCombobox
                value={supplier}
                control={control}
                invalid={Boolean(errors.supplierId)}
                onChange={(s) => {
                  setSupplier(s);
                  form.setValue('supplierId', s?.id ?? '', {
                    shouldValidate: form.formState.isSubmitted,
                  });
                }}
              />
            )}
          </Field>
          <Field
            label={t('purchaseOrders.fields.branch')}
            htmlFor="po-branch"
            error={errors.branchId?.message}
            hint={t('purchaseOrders.branchHint')}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="branchId"
                render={({ field }) => (
                  <BranchSelect
                    value={field.value || null}
                    onChange={(v) => field.onChange(v ?? '')}
                    control={control}
                  />
                )}
              />
            )}
          </Field>
          <Field
            label={t('purchaseOrders.fields.orderDate')}
            htmlFor="po-date"
            error={errors.orderDate?.message}
          >
            <Input type="date" max={today} {...form.register('orderDate')} />
          </Field>
          <Field
            label={t('purchaseOrders.fields.expectedDate')}
            htmlFor="po-expected"
            error={errors.expectedDate?.message}
          >
            <Input
              type="date"
              {...form.register('expectedDate', { setValueAs: (v: string | null) => v || null })}
            />
          </Field>
        </div>

        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t('purchaseOrders.lines')}</legend>
          <div className="text-muted-foreground hidden grid-cols-[1fr_8rem_9rem_8rem_auto] gap-2 px-1 text-xs font-medium sm:grid">
            <span>{t('inventory.fields.item')}</span>
            <span>{t('inventory.fields.quantity')}</span>
            <span>{t('inventory.fields.unitCost')}</span>
            <span className="text-right">{t('purchaseOrders.fields.lineTotal')}</span>
            <span className="w-9" />
          </div>
          <ul className="grid gap-2">
            {fields.map((field, index) => {
              const rowErr = errors.lines?.[index];
              const key = keys[index] ?? index;
              const item = items[key] ?? null;
              const row = lines[index];
              const amount = row ? lineTotal(row.quantity, row.unitCost) : null;
              return (
                <li
                  key={field.id}
                  className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_8rem_9rem_8rem_auto] sm:items-start sm:border-0 sm:p-0"
                >
                  <Controller
                    control={form.control}
                    name={`lines.${index}.itemId`}
                    render={({ field: c }) => (
                      <ItemCombobox
                        value={item}
                        invalid={Boolean(rowErr?.itemId)}
                        control={{
                          id: `po-line-item-${index}`,
                          'aria-invalid': rowErr?.itemId ? true : undefined,
                          'aria-describedby': undefined,
                        }}
                        onChange={(i) => {
                          setItems((m) => {
                            const next = { ...m };
                            if (i) next[key] = i;
                            else delete next[key];
                            return next;
                          });
                          c.onChange(i?.id ?? '');
                        }}
                      />
                    )}
                  />
                  <div className="relative">
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={t('inventory.fields.quantity')}
                      aria-invalid={rowErr?.quantity ? true : undefined}
                      className={item ? 'pr-12' : undefined}
                      {...form.register(`lines.${index}.quantity`)}
                    />
                    {item && (
                      <span className="text-muted-foreground pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs">
                        {t(`inventory.unit.${item.unit}`)}
                      </span>
                    )}
                  </div>
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    aria-label={t('inventory.fields.unitCost')}
                    aria-invalid={rowErr?.unitCost ? true : undefined}
                    {...form.register(`lines.${index}.unitCost`)}
                  />
                  <div className="tabular flex min-h-9 items-center justify-end text-sm">
                    {amount != null ? f.money(amount, 'TZS') : '—'}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('inventory.actions.removeLine')}
                    disabled={fields.length <= 1}
                    onClick={() => removeLine(index)}
                  >
                    <Trash2Icon />
                  </Button>
                  {(rowErr?.itemId || rowErr?.quantity || rowErr?.unitCost || rowErr?.message) && (
                    <p className="text-destructive text-xs sm:col-span-5">
                      {localizeMessage(
                        rowErr.itemId?.message ??
                          rowErr.quantity?.message ??
                          rowErr.unitCost?.message ??
                          rowErr.message ??
                          '',
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {errors.lines?.message && (
            <p className="text-destructive text-xs">{localizeMessage(errors.lines.message)}</p>
          )}
          {errors.lines?.root?.message && (
            <p className="text-destructive text-xs">{localizeMessage(errors.lines.root.message)}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={fields.length >= 100}
              onClick={addLine}
            >
              <PlusIcon /> {t('inventory.actions.addLine')}
            </Button>
            <div className="text-right">
              <p className="text-muted-foreground text-xs">{t('purchaseOrders.fields.total')}</p>
              <p className="tabular text-lg font-semibold">{f.money(total, 'TZS')}</p>
            </div>
          </div>
        </fieldset>

        <Field
          label={t('purchaseOrders.fields.notes')}
          htmlFor="po-notes"
          error={errors.notes?.message}
        >
          <Textarea rows={2} {...form.register('notes')} />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="po-form" loading={save.isPending}>
          {order ? t('common.saveChanges') : t('purchaseOrders.saveDraft')}
        </Button>
      </DialogFooter>
    </>
  );
}
