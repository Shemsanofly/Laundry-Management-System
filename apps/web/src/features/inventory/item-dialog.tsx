import { zodResolver } from '@hookform/resolvers/zod';
import {
  INVENTORY_CATEGORIES,
  STOCK_UNITS,
  inventoryItemInputSchema,
  type InventoryItemDetailDto,
  type InventoryItemDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { LowStockBadge } from './common';
import { decimalOrNull, useInventoryFormat } from './format';
import { invalidateStock, invKeys } from './queries';

type FormValues = z.input<typeof inventoryItemInputSchema>;
export const NEW_ITEM = 'new';

export function ItemDialog({
  item,
  onClose,
}: {
  item: InventoryItemDto | typeof NEW_ITEM | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(item)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        {item && (
          <ItemForm
            key={item === NEW_ITEM ? NEW_ITEM : item.id}
            item={item === NEW_ITEM ? null : item}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ItemForm({ item, onClose }: { item: InventoryItemDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = item ? can('inventory.edit') : can('inventory.create');
  const detail = useQuery({
    queryKey: [...invKeys.items, item?.id],
    queryFn: ({ signal }) =>
      api<InventoryItemDetailDto>(`/inventory/items/${item!.id}`, { signal }),
    enabled: Boolean(item),
  });
  const hasMovements = (detail.data?.movementCount ?? 0) > 0;
  const form = useForm<FormValues>({
    resolver: zodResolver(inventoryItemInputSchema),
    defaultValues: {
      sku: item?.sku ?? '',
      name: item?.name ?? '',
      category: item?.category ?? 'DETERGENT',
      unit: item?.unit ?? 'KG',
      description: item?.description ?? '',
      reorderLevel: item?.reorderLevel ?? null,
      isActive: item?.isActive ?? true,
    },
  });
  const { errors } = form.formState;

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      item
        ? api<InventoryItemDto>(`/inventory/items/${item.id}`, { method: 'PATCH', body: values })
        : api<InventoryItemDto>('/inventory/items', { method: 'POST', body: values }),
    onSuccess: (saved) => {
      invalidateStock(qc);
      toast.success(
        item
          ? t('inventory.items.saved', { name: saved.name })
          : t('inventory.items.created', { name: saved.name }),
      );
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'SKU_TAKEN')
        form.setError('sku', { message: t('inventory.items.skuTaken') });
      else showApiError(err, form);
    },
  });

  const remove = useMutation({
    mutationFn: () => api(`/inventory/items/${item!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      invalidateStock(qc);
      toast.success(t('inventory.items.deleted', { name: item!.name }));
      onClose();
    },
  });

  const askDelete = () =>
    confirm({
      title: t('inventory.items.deleteTitle', { name: item!.name }),
      description: t('inventory.items.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: () =>
        remove.mutateAsync().catch((err: unknown) => {
          if (err instanceof ApiError && err.code === 'ITEM_IN_USE')
            toast.error(t('inventory.items.inUse'));
          else showApiError(err);
          throw err;
        }),
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{item ? item.name : t('inventory.items.add')}</DialogTitle>
        <DialogDescription>{t('inventory.items.formDescription')}</DialogDescription>
      </DialogHeader>
      <form id="item-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <fieldset disabled={!editable} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Field
              label={t('inventory.fields.sku')}
              htmlFor="item-sku"
              error={errors.sku?.message}
              required
            >
              <Input className="font-mono uppercase" autoComplete="off" {...form.register('sku')} />
            </Field>
            <Field
              label={t('inventory.fields.name')}
              htmlFor="item-name"
              error={errors.name?.message}
              required
            >
              <Input {...form.register('name')} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label={t('inventory.fields.category')}
              htmlFor="item-category"
              error={errors.category?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={!editable}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {INVENTORY_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`inventory.category.${c}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('inventory.fields.unit')}
              htmlFor="item-unit"
              error={errors.unit?.message}
              hint={hasMovements ? t('inventory.items.unitLocked') : undefined}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="unit"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!editable || hasMovements}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STOCK_UNITS.map((u) => (
                          <SelectItem key={u} value={u}>
                            {t(`inventory.unitName.${u}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('inventory.fields.reorderLevel')}
              htmlFor="item-reorder"
              error={errors.reorderLevel?.message}
              hint={t('inventory.items.reorderHint')}
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                {...form.register('reorderLevel', { setValueAs: decimalOrNull })}
              />
            </Field>
          </div>
          <Field
            label={t('inventory.fields.description')}
            htmlFor="item-description"
            error={errors.description?.message}
          >
            <Textarea rows={2} {...form.register('description')} />
          </Field>
          <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div>
              <Label htmlFor="item-active">{t('inventory.items.active')}</Label>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {t('inventory.items.activeHint')}
              </p>
            </div>
            <Controller
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <Switch
                  id="item-active"
                  checked={Boolean(field.value)}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </div>
        </fieldset>
      </form>
      {item && detail.data && <ItemLevels detail={detail.data} />}
      <DialogFooter className="sm:justify-between">
        {item && can('inventory.delete') ? (
          <Button variant="ghost" className="text-destructive" onClick={askDelete}>
            <Trash2Icon /> {t('common.delete')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {editable ? t('common.cancel') : t('inventory.close')}
          </Button>
          {editable && (
            <Button type="submit" form="item-form" loading={save.isPending}>
              {item ? t('common.saveChanges') : t('inventory.items.add')}
            </Button>
          )}
        </div>
      </DialogFooter>
      {dialog}
    </>
  );
}

function ItemLevels({ detail }: { detail: InventoryItemDetailDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const fmt = useInventoryFormat();
  if (!detail.levels.length)
    return <p className="text-muted-foreground text-sm">{t('inventory.items.noStock')}</p>;
  return (
    <section aria-label={t('inventory.items.levelsTitle')} className="grid gap-2">
      <h3 className="text-sm font-medium">{t('inventory.items.levelsTitle')}</h3>
      <ul className="divide-y rounded-lg border text-sm">
        {detail.levels.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="flex items-center gap-2">
              {l.branch.name}
              {l.isLow && <LowStockBadge />}
            </span>
            <span className="tabular text-right">
              {fmt.qtyUnit(l.quantity, l.item.unit)}
              <span className="text-muted-foreground ml-2 text-xs">{f.money(l.value, 'TZS')}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        {t('inventory.items.movementCount', { count: detail.movementCount })}
      </p>
    </section>
  );
}
