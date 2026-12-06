/** Dialogs that post stock movements: opening stock, adjustment, consumption and transfer. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  openingStockSchema,
  stockAdjustmentSchema,
  stockConsumptionSchema,
  stockLevelUpdateSchema,
  stockTransferSchema,
  type StockChangeResultDto,
  type StockLevelDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import {
  Controller,
  useFieldArray,
  useForm,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from 'react-hook-form';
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
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { BranchSelect, ItemCombobox, type ItemRef } from './common';
import { decimalOrNull, useInventoryFormat } from './format';
import { invalidateStock, useBranchOptions } from './queries';
import { localizeMessage } from '@/lib/messages';

export type StockAction = 'opening' | 'adjustment' | 'consumption' | 'transfer';

/** Picks the only branch when there is one, else the branch the list is filtered on. */
function useDefaultBranch(preferred: string | null | undefined) {
  const branches = useBranchOptions();
  const list = branches.data ?? [];
  if (preferred && list.some((b) => b.id === preferred)) return preferred;
  return list.length === 1 ? list[0]!.id : '';
}

function useStockMutation<T>(path: string, onDone: () => void, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: T) =>
      api<StockChangeResultDto>(path, { method: 'POST', body }).then((r) => r.movements),
    onSuccess: () => {
      invalidateStock(qc);
      toast.success(message);
      onDone();
    },
  });
}

export function StockActionDialog({
  action,
  branchId,
  item,
  onClose,
}: {
  action: StockAction | null;
  branchId?: string | null;
  item?: ItemRef | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(action)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className={action === 'consumption' || action === 'transfer' ? 'sm:max-w-2xl' : undefined}
      >
        {action === 'opening' && <OpeningForm branchId={branchId} item={item} onClose={onClose} />}
        {action === 'adjustment' && (
          <AdjustmentForm branchId={branchId} item={item} onClose={onClose} />
        )}
        {action === 'consumption' && <ConsumptionForm branchId={branchId} onClose={onClose} />}
        {action === 'transfer' && <TransferForm branchId={branchId} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

// ── Opening stock ─────────────────────────────────────────────────────────

type OpeningValues = z.input<typeof openingStockSchema>;

function OpeningForm({
  branchId,
  item: initialItem,
  onClose,
}: {
  branchId?: string | null;
  item?: ItemRef | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [item, setItem] = React.useState<ItemRef | null>(initialItem ?? null);
  const defaultBranch = useDefaultBranch(branchId);
  const form = useForm<OpeningValues>({
    resolver: zodResolver(openingStockSchema),
    defaultValues: {
      branchId: defaultBranch,
      itemId: initialItem?.id ?? '',
      quantity: '',
      unitCost: '',
    },
  });
  const { errors } = form.formState;
  const save = useStockMutation<OpeningValues>(
    '/inventory/opening',
    onClose,
    t('inventory.actions.openingDone'),
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('inventory.actions.opening')}</DialogTitle>
        <DialogDescription>{t('inventory.actions.openingDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="opening-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) =>
          save.mutate(v, { onError: (e) => showApiError(e, form) }),
        )}
      >
        <Field
          label={t('inventory.fields.branch')}
          htmlFor="opening-branch"
          error={errors.branchId?.message}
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
          label={t('inventory.fields.item')}
          htmlFor="opening-item"
          error={errors.itemId?.message}
          required
        >
          {(control) => (
            <ItemCombobox
              value={item}
              control={control}
              invalid={Boolean(errors.itemId)}
              onChange={(i) => {
                setItem(i);
                form.setValue('itemId', i?.id ?? '', {
                  shouldValidate: form.formState.isSubmitted,
                });
              }}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={
              item
                ? t('inventory.fields.quantityIn', { unit: t(`inventory.unit.${item.unit}`) })
                : t('inventory.fields.quantity')
            }
            htmlFor="opening-qty"
            error={errors.quantity?.message}
            required
          >
            <Input inputMode="decimal" autoComplete="off" {...form.register('quantity')} />
          </Field>
          <Field
            label={t('inventory.fields.unitCost')}
            htmlFor="opening-cost"
            error={errors.unitCost?.message}
            hint={t('inventory.actions.unitCostHint')}
            required
          >
            <Input inputMode="decimal" autoComplete="off" {...form.register('unitCost')} />
          </Field>
        </div>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="opening-form" loading={save.isPending}>
          {t('inventory.actions.openingSubmit')}
        </Button>
      </DialogFooter>
    </>
  );
}

// ── Adjustment ────────────────────────────────────────────────────────────

type AdjustmentValues = z.input<typeof stockAdjustmentSchema>;

function AdjustmentForm({
  branchId,
  item: initialItem,
  onClose,
}: {
  branchId?: string | null;
  item?: ItemRef | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [item, setItem] = React.useState<ItemRef | null>(initialItem ?? null);
  const [direction, setDirection] = React.useState<'add' | 'remove'>('remove');
  const defaultBranch = useDefaultBranch(branchId);
  const form = useForm<AdjustmentValues>({
    resolver: zodResolver(stockAdjustmentSchema),
    defaultValues: {
      branchId: defaultBranch,
      itemId: initialItem?.id ?? '',
      quantity: '',
      unitCost: null,
      reason: '',
    },
  });
  const { errors } = form.formState;
  const save = useStockMutation<AdjustmentValues>(
    '/inventory/adjustments',
    onClose,
    t('inventory.actions.adjustmentDone'),
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('inventory.actions.adjustment')}</DialogTitle>
        <DialogDescription>{t('inventory.actions.adjustmentDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="adjust-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          const qty = String(v.quantity).replace(/^[-+]/, '');
          save.mutate(
            {
              ...v,
              quantity: direction === 'remove' ? `-${qty}` : qty,
              unitCost: direction === 'add' ? v.unitCost : null,
            },
            { onError: (e) => showApiError(e, form) },
          );
        })}
      >
        <Field
          label={t('inventory.fields.branch')}
          htmlFor="adjust-branch"
          error={errors.branchId?.message}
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
          label={t('inventory.fields.item')}
          htmlFor="adjust-item"
          error={errors.itemId?.message}
          required
        >
          {(control) => (
            <ItemCombobox
              value={item}
              control={control}
              invalid={Boolean(errors.itemId)}
              onChange={(i) => {
                setItem(i);
                form.setValue('itemId', i?.id ?? '', {
                  shouldValidate: form.formState.isSubmitted,
                });
              }}
            />
          )}
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t('inventory.actions.direction')}</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {(['remove', 'add'] as const).map((d) => (
              <label
                key={d}
                className="has-[:checked]:border-primary has-[:checked]:bg-primary/5 flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm"
              >
                <input
                  type="radio"
                  name="adjust-direction"
                  value={d}
                  checked={direction === d}
                  onChange={() => setDirection(d)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">{t(`inventory.actions.${d}`)}</span>
                  <span className="text-muted-foreground block text-xs">
                    {t(`inventory.actions.${d}Hint`)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={
              item
                ? t('inventory.fields.quantityIn', { unit: t(`inventory.unit.${item.unit}`) })
                : t('inventory.fields.quantity')
            }
            htmlFor="adjust-qty"
            error={errors.quantity?.message}
            required
          >
            <Input inputMode="decimal" autoComplete="off" {...form.register('quantity')} />
          </Field>
          {direction === 'add' && (
            <Field
              label={t('inventory.fields.unitCost')}
              htmlFor="adjust-cost"
              error={errors.unitCost?.message}
              hint={t('inventory.actions.adjustCostHint')}
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                {...form.register('unitCost', { setValueAs: decimalOrNull })}
              />
            </Field>
          )}
        </div>
        <Field
          label={t('inventory.fields.reason')}
          htmlFor="adjust-reason"
          error={errors.reason?.message}
          required
        >
          <Textarea
            rows={2}
            placeholder={t('inventory.actions.reasonPlaceholder')}
            {...form.register('reason')}
          />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="adjust-form" loading={save.isPending}>
          {t('inventory.actions.adjustmentSubmit')}
        </Button>
      </DialogFooter>
    </>
  );
}

// ── Multi-line editor (consumption, transfer) ─────────────────────────────

interface LineValues {
  items: { itemId: string; quantity: string }[];
}

function StockLinesEditor<T extends LineValues>({
  control,
  register,
  errors,
  idPrefix,
}: {
  control: Control<T>;
  register: UseFormRegister<T>;
  errors: FieldErrors<T>;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  // The generic form type is narrowed to the shape this editor edits.
  const c = control as unknown as Control<LineValues>;
  const reg = register as unknown as UseFormRegister<LineValues>;
  const errs = errors as FieldErrors<LineValues>;
  const { fields, append, remove } = useFieldArray({ control: c, name: 'items', keyName: 'key' });
  const [picked, setPicked] = React.useState<Record<string, ItemRef>>({});

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 text-sm font-medium">{t('inventory.fields.items')}</legend>
      <ul className="grid gap-2">
        {fields.map((field, index) => {
          const rowErr = errs.items?.[index];
          const item = picked[field.key] ?? null;
          return (
            <li
              key={field.key}
              className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_9rem_auto] sm:items-start sm:border-0 sm:p-0"
            >
              <Controller
                control={c}
                name={`items.${index}.itemId`}
                render={({ field: f }) => (
                  <ItemCombobox
                    value={item}
                    invalid={Boolean(rowErr?.itemId)}
                    control={{
                      id: `${idPrefix}-item-${index}`,
                      'aria-invalid': rowErr?.itemId ? true : undefined,
                      'aria-describedby': undefined,
                    }}
                    onChange={(i) => {
                      setPicked((p) => {
                        const next = { ...p };
                        if (i) next[field.key] = i;
                        else delete next[field.key];
                        return next;
                      });
                      f.onChange(i?.id ?? '');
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
                  {...reg(`items.${index}.quantity`)}
                />
                {item && (
                  <span className="text-muted-foreground pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs">
                    {t(`inventory.unit.${item.unit}`)}
                  </span>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('inventory.actions.removeLine')}
                disabled={fields.length <= 1}
                onClick={() => remove(index)}
              >
                <Trash2Icon />
              </Button>
              {(rowErr?.itemId || rowErr?.quantity || rowErr?.message) && (
                <p className="text-destructive text-xs sm:col-span-3">
                  {localizeMessage(
                    rowErr.itemId?.message ?? rowErr.quantity?.message ?? rowErr.message ?? '',
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {errs.items?.message && (
        <p className="text-destructive text-xs">{localizeMessage(errs.items.message)}</p>
      )}
      {errs.items?.root?.message && (
        <p className="text-destructive text-xs">{localizeMessage(errs.items.root.message)}</p>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={fields.length >= 50}
          onClick={() => append({ itemId: '', quantity: '' })}
        >
          <PlusIcon /> {t('inventory.actions.addLine')}
        </Button>
      </div>
    </fieldset>
  );
}

// ── Consumption ───────────────────────────────────────────────────────────

type ConsumptionValues = z.input<typeof stockConsumptionSchema>;

function ConsumptionForm({ branchId, onClose }: { branchId?: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const defaultBranch = useDefaultBranch(branchId);
  const form = useForm<ConsumptionValues>({
    resolver: zodResolver(stockConsumptionSchema),
    defaultValues: { branchId: defaultBranch, reason: '', items: [{ itemId: '', quantity: '' }] },
  });
  const { errors } = form.formState;
  const save = useStockMutation<ConsumptionValues>(
    '/inventory/consumption',
    onClose,
    t('inventory.actions.consumptionDone'),
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('inventory.actions.consumption')}</DialogTitle>
        <DialogDescription>{t('inventory.actions.consumptionDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="consume-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) =>
          save.mutate(v, { onError: (e) => showApiError(e, form) }),
        )}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('inventory.fields.branch')}
            htmlFor="consume-branch"
            error={errors.branchId?.message}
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
            label={t('inventory.fields.reason')}
            htmlFor="consume-reason"
            error={errors.reason?.message}
            required
          >
            <Input
              placeholder={t('inventory.actions.consumptionPlaceholder')}
              {...form.register('reason')}
            />
          </Field>
        </div>
        <StockLinesEditor
          control={form.control}
          register={form.register}
          errors={errors}
          idPrefix="consume"
        />
        <p className="text-muted-foreground text-xs">
          {t('inventory.actions.consumptionBatchHint')}
        </p>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="consume-form" loading={save.isPending}>
          {t('inventory.actions.consumptionSubmit')}
        </Button>
      </DialogFooter>
    </>
  );
}

// ── Transfer ──────────────────────────────────────────────────────────────

type TransferValues = z.input<typeof stockTransferSchema>;

function TransferForm({ branchId, onClose }: { branchId?: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const defaultBranch = useDefaultBranch(branchId);
  const form = useForm<TransferValues>({
    resolver: zodResolver(stockTransferSchema),
    defaultValues: {
      fromBranchId: defaultBranch,
      toBranchId: '',
      reason: '',
      items: [{ itemId: '', quantity: '' }],
    },
  });
  const { errors } = form.formState;
  const from = form.watch('fromBranchId');
  const save = useStockMutation<TransferValues>(
    '/inventory/transfers',
    onClose,
    t('inventory.actions.transferDone'),
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('inventory.actions.transfer')}</DialogTitle>
        <DialogDescription>{t('inventory.actions.transferDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="transfer-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) =>
          save.mutate(v, { onError: (e) => showApiError(e, form) }),
        )}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('inventory.fields.fromBranch')}
            htmlFor="transfer-from"
            error={errors.fromBranchId?.message}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="fromBranchId"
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
            label={t('inventory.fields.toBranch')}
            htmlFor="transfer-to"
            error={errors.toBranchId?.message}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="toBranchId"
                render={({ field }) => (
                  <BranchSelect
                    value={field.value || null}
                    onChange={(v) => field.onChange(v ?? '')}
                    control={control}
                    exclude={from}
                  />
                )}
              />
            )}
          </Field>
        </div>
        <StockLinesEditor
          control={form.control}
          register={form.register}
          errors={errors}
          idPrefix="transfer"
        />
        <Field
          label={t('inventory.fields.note')}
          htmlFor="transfer-reason"
          error={errors.reason?.message}
        >
          <Input {...form.register('reason')} />
        </Field>
        <p className="text-muted-foreground text-xs">{t('inventory.actions.transferCostHint')}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="transfer-form" loading={save.isPending}>
          {t('inventory.actions.transferSubmit')}
        </Button>
      </DialogFooter>
    </>
  );
}

// ── Reorder level ─────────────────────────────────────────────────────────

type ReorderValues = z.input<typeof stockLevelUpdateSchema>;

export function ReorderLevelDialog({
  level,
  onClose,
}: {
  level: StockLevelDto | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(level)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        {level && <ReorderForm key={level.id} level={level} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ReorderForm({ level, onClose }: { level: StockLevelDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fmt = useInventoryFormat();
  const form = useForm<ReorderValues>({
    resolver: zodResolver(stockLevelUpdateSchema),
    defaultValues: {
      itemId: level.item.id,
      branchId: level.branch.id,
      reorderLevel: level.branchReorderLevel,
    },
  });
  const save = useMutation({
    mutationFn: (body: ReorderValues) =>
      api<StockLevelDto>('/inventory/levels', { method: 'PUT', body }),
    onSuccess: () => {
      invalidateStock(qc);
      toast.success(
        t('inventory.stock.reorderSaved', { item: level.item.name, branch: level.branch.name }),
      );
      onClose();
    },
    onError: (e) => showApiError(e, form),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('inventory.stock.reorderTitle')}</DialogTitle>
        <DialogDescription>
          {t('inventory.stock.reorderDescription', {
            item: level.item.name,
            branch: level.branch.name,
          })}
        </DialogDescription>
      </DialogHeader>
      <form id="reorder-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <Field
          label={t('inventory.fields.reorderLevelIn', {
            unit: t(`inventory.unit.${level.item.unit}`),
          })}
          htmlFor="reorder-level"
          error={form.formState.errors.reorderLevel?.message}
          hint={t('inventory.stock.reorderHint', {
            current: fmt.qtyUnit(level.quantity, level.item.unit),
          })}
        >
          <Input
            inputMode="decimal"
            autoComplete="off"
            {...form.register('reorderLevel', { setValueAs: decimalOrNull })}
          />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="reorder-form" loading={save.isPending}>
          {t('common.saveChanges')}
        </Button>
      </DialogFooter>
    </>
  );
}
