import { zodResolver } from '@hookform/resolvers/zod';
import {
  COUNT_REQUIRED_FOR,
  ORDER_PRIORITIES,
  discrepancyCreateSchema,
  orderItemsReplaceSchema,
  orderUpdateSchema,
  type CountCheckpoint,
  type OrderDetailDto,
  type OrderItemDto,
  type OrderStatus,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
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
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/features/auth/auth-context';
import {
  invalidateOperations,
  opsKeys,
  useLinenCategories,
  useServices,
} from '@/features/ops/queries';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import {
  handleOrderError,
  isoToWallTime,
  useCustomerLocations,
  usePriceQuote,
  wallTimeToIso,
} from './order-helpers';
import type { ItemsForm } from './order-items';
import { OrderItemsEditor } from './order-items-editor';

/** Saves the returned order into the cache and refreshes everything that depends on orders. */
function useOrderSaved() {
  const qc = useQueryClient();
  return (order: OrderDetailDto) => {
    qc.setQueryData(opsKeys.order(order.id), order);
    invalidateOperations(qc);
  };
}

const WEIGHT_RE = /^\d{1,7}(\.\d{1,3})?$/;

/** The count the linen is compared with at a checkpoint (null at collection). */
function baselineOf(item: OrderItemDto, checkpoint: CountCheckpoint): number | null {
  if (checkpoint === 'RECEIVED') return item.qtyCollected;
  if (checkpoint === 'DELIVERED') return item.qtyReceived;
  return null;
}

/** Proposed count: the value already recorded, else the previous checkpoint, else expected. */
function defaultCount(item: OrderItemDto, checkpoint: CountCheckpoint): number {
  const chain =
    checkpoint === 'COLLECTED'
      ? [item.qtyCollected]
      : checkpoint === 'RECEIVED'
        ? [item.qtyReceived, item.qtyCollected]
        : [item.qtyDelivered, item.qtyReceived, item.qtyCollected];
  return chain.find((v) => v !== null && v !== undefined) ?? item.qtyExpected;
}

export type CountsMode =
  { kind: 'transition'; to: OrderStatus } | { kind: 'correction'; checkpoint: CountCheckpoint };

/**
 * Records a count of every item: when moving into a counted status (collection, receipt,
 * delivery) or when correcting an earlier count. Weights of per-kg items can be entered too.
 */
export function CountsDialog({
  order,
  mode,
  onClose,
}: {
  order: OrderDetailDto;
  mode: CountsMode | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const saved = useOrderSaved();
  const checkpoint: CountCheckpoint | undefined =
    mode?.kind === 'transition' ? COUNT_REQUIRED_FOR[mode.to] : mode?.checkpoint;
  const [counts, setCounts] = React.useState<Record<string, string>>({});
  const [weights, setWeights] = React.useState<Record<string, string>>({});
  const [text, setText] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!mode || !checkpoint) return;
    setCounts(
      Object.fromEntries(order.items.map((i) => [i.id, String(defaultCount(i, checkpoint))])),
    );
    setWeights(Object.fromEntries(order.items.map((i) => [i.id, i.weightKg ?? ''])));
    setText('');
    setError(null);
  }, [mode, checkpoint, order.items]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      mode?.kind === 'transition'
        ? api<OrderDetailDto>(`/orders/${order.id}/transition`, { method: 'POST', body })
        : api<OrderDetailDto>(`/orders/${order.id}/counts`, { method: 'PUT', body }),
    onSuccess: (o) => {
      saved(o);
      toast.success(
        mode?.kind === 'transition'
          ? t('orders.moved', { number: o.orderNumber, status: t(`orderStatus.${o.status}`) })
          : t('orders.countsCorrected'),
      );
      if (o.openDiscrepancies > order.openDiscrepancies)
        toast.warning(t('orders.discrepanciesRaised'));
      onClose();
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  if (!mode || !checkpoint) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const countList = order.items.map((i) => ({
      itemId: i.id,
      quantity: Number(counts[i.id]),
    }));
    if (countList.some((c) => !Number.isInteger(c.quantity) || c.quantity < 0)) {
      return setError(t('orders.countInvalid'));
    }
    const weightList = order.items
      .filter((i) => i.unit === 'KG' && (weights[i.id] ?? '').trim() !== '')
      .map((i) => ({ itemId: i.id, weightKg: weights[i.id]!.trim() }))
      .filter((w) => w.weightKg !== (order.items.find((i) => i.id === w.itemId)?.weightKg ?? ''));
    if (weightList.some((w) => !WEIGHT_RE.test(w.weightKg))) {
      return setError(t('orders.weightInvalid'));
    }
    if (mode.kind === 'correction' && text.trim().length < 3) {
      return setError(t('orders.reasonRequired'));
    }
    save.mutate(
      mode.kind === 'transition'
        ? {
            to: mode.to,
            version: order.version,
            note: text.trim() || null,
            counts: countList,
            ...(weightList.length ? { weights: weightList } : {}),
          }
        : {
            version: order.version,
            checkpoint,
            counts: countList,
            ...(weightList.length ? { weights: weightList } : {}),
            reason: text.trim(),
          },
    );
  };

  const hasKg = order.items.some((i) => i.unit === 'KG');
  const partial = mode.kind === 'transition' && mode.to === 'PARTIALLY_DELIVERED';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode.kind === 'transition'
              ? t('orders.counts.title', { status: t(`orderStatus.${mode.to}`) })
              : t('orders.counts.correctTitle', { checkpoint: t(`countCheckpoint.${checkpoint}`) })}
          </DialogTitle>
          <DialogDescription>
            {partial
              ? t('orders.counts.partialHint')
              : mode.kind === 'transition'
                ? t('orders.counts.description')
                : t('orders.counts.correctDescription')}
          </DialogDescription>
        </DialogHeader>
        <form id="order-counts" noValidate onSubmit={submit} className="grid gap-4">
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('orders.fields.item')}</TableHead>
                  <TableHead className="text-right">{t('orders.counts.reference')}</TableHead>
                  <TableHead className="w-28">{t('orders.counts.counted')}</TableHead>
                  {hasKg && <TableHead className="w-28">{t('orders.fields.weight')}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((item) => {
                  const base = baselineOf(item, checkpoint) ?? item.qtyExpected;
                  const value = Number(counts[item.id]);
                  const diff = Number.isInteger(value) ? value - base : 0;
                  const label = `${item.linenCategory.name} · ${item.service.name}`;
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-normal">
                        <span className="font-medium">{item.linenCategory.name}</span>
                        <span className="text-muted-foreground block text-xs">
                          {item.service.name}
                        </span>
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {base}
                        {diff !== 0 && !partial && (
                          <span
                            className={cn(
                              'block text-xs font-medium',
                              diff < 0
                                ? 'text-destructive'
                                : 'dark:text-warning text-[oklch(0.5_0.12_65)]',
                            )}
                          >
                            {diff > 0 ? `+${diff}` : diff}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          aria-label={t('orders.counts.countFor', { item: label })}
                          value={counts[item.id] ?? ''}
                          onChange={(e) => setCounts((c) => ({ ...c, [item.id]: e.target.value }))}
                        />
                      </TableCell>
                      {hasKg && (
                        <TableCell>
                          {item.unit === 'KG' ? (
                            <Input
                              inputMode="decimal"
                              placeholder={t('orders.weightPlaceholder')}
                              aria-label={t('orders.counts.weightFor', { item: label })}
                              value={weights[item.id] ?? ''}
                              onChange={(e) =>
                                setWeights((w) => ({ ...w, [item.id]: e.target.value }))
                              }
                            />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Field
            label={mode.kind === 'transition' ? t('orders.fields.note') : t('orders.fields.reason')}
            htmlFor="counts-text"
            required={mode.kind === 'correction'}
            error={error ?? undefined}
          >
            <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="order-counts" loading={save.isPending}>
            {mode.kind === 'transition' ? t('orders.counts.confirm') : t('orders.counts.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks for a reason, then calls `onSubmit` (hold, cancel). */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive,
  maxLength,
  pending,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  maxLength: number;
  pending: boolean;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          id="order-reason"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return setError(t('orders.reasonRequired'));
            onSubmit(reason.trim());
          }}
        >
          <Field
            label={t('orders.fields.reason')}
            htmlFor="reason"
            required
            error={error ?? undefined}
          >
            <Textarea
              rows={3}
              maxLength={maxLength}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="order-reason"
            variant={destructive ? 'destructive' : 'default'}
            loading={pending}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type DetailsValues = z.input<typeof orderUpdateSchema>;
const NO_LOCATION = '__none';

/** Edits scheduling and reference details of an order. */
export function EditDetailsDialog({
  order,
  open,
  onClose,
}: {
  order: OrderDetailDto;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const saved = useOrderSaved();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const locations = useCustomerLocations(open ? order.customer.id : undefined);
  const [collectionAt, setCollectionAt] = React.useState('');
  const [dueAt, setDueAt] = React.useState('');
  const [timeError, setTimeError] = React.useState<string | null>(null);
  const form = useForm<DetailsValues>({ resolver: zodResolver(orderUpdateSchema) });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (!open) return;
    form.reset({
      version: order.version,
      locationId: order.location?.id ?? null,
      priority: order.priority,
      isExpress: order.isExpress,
      customerReference: order.customerReference ?? '',
      notes: order.notes ?? '',
    });
    setCollectionAt(isoToWallTime(order.collectionDate, tz));
    setDueAt(isoToWallTime(order.dueAt, tz));
    setTimeError(null);
  }, [open, order, form, tz]);

  const save = useMutation({
    mutationFn: (body: DetailsValues) =>
      api<OrderDetailDto>(`/orders/${order.id}`, { method: 'PATCH', body }),
    onSuccess: (o) => {
      saved(o);
      toast.success(t('orders.saved'));
      onClose();
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  const submit = form.handleSubmit((values) => {
    setTimeError(null);
    const collection = collectionAt ? wallTimeToIso(collectionAt, tz) : null;
    const due = dueAt ? wallTimeToIso(dueAt, tz) : null;
    if ((collectionAt && !collection) || (dueAt && !due))
      return setTimeError(t('orders.invalidDateTime'));
    save.mutate({
      ...values,
      version: order.version,
      collectionDate: collection,
      dueAt: due,
      customerReference: values.customerReference || null,
      notes: values.notes || null,
    });
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('orders.editDetails')}</DialogTitle>
          <DialogDescription>{t('orders.editDetailsDescription')}</DialogDescription>
        </DialogHeader>
        <form id="order-details" noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <Field label={t('orders.fields.location')} htmlFor="d-location">
            {(control) => (
              <Controller
                control={form.control}
                name="locationId"
                render={({ field }) => (
                  <Select
                    value={field.value ?? NO_LOCATION}
                    onValueChange={(v) => field.onChange(v === NO_LOCATION ? null : v)}
                  >
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_LOCATION}>{t('orders.noLocation')}</SelectItem>
                      {locations.data?.map((l) => (
                        <SelectItem key={l.id} value={l.id}>
                          {l.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field label={t('orders.fields.priority')} htmlFor="d-priority">
            {(control) => (
              <Controller
                control={form.control}
                name="priority"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ORDER_PRIORITIES.map((p) => (
                        <SelectItem key={p} value={p}>
                          {t(`orderPriority.${p}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field
            label={t('orders.fields.collectionDate')}
            htmlFor="d-collection"
            hint={t('orders.timeZoneHint', { zone: tz })}
          >
            <Input
              type="datetime-local"
              value={collectionAt}
              onChange={(e) => setCollectionAt(e.target.value)}
            />
          </Field>
          <Field
            label={t('orders.fields.dueAt')}
            htmlFor="d-due"
            error={timeError ?? errors.dueAt?.message}
          >
            <Input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </Field>
          <Field
            label={t('orders.fields.customerReference')}
            htmlFor="d-ref"
            error={errors.customerReference?.message}
          >
            <Input {...form.register('customerReference')} />
          </Field>
          <Controller
            control={form.control}
            name="isExpress"
            render={({ field }) => (
              <label className="flex items-center justify-between gap-3 self-end text-sm">
                <span className="font-medium">{t('orders.fields.express')}</span>
                <Switch
                  checked={field.value ?? false}
                  onCheckedChange={field.onChange}
                  disabled={Boolean(order.invoice)}
                />
              </label>
            )}
          />
          <Field
            label={t('orders.fields.notes')}
            htmlFor="d-notes"
            error={errors.notes?.message}
            className="sm:col-span-2"
          >
            <Textarea rows={3} {...form.register('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="order-details" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ItemsValues = z.input<typeof orderItemsReplaceSchema>;

/** Replaces the order lines (allowed until washing starts). */
export function EditItemsDialog({
  order,
  open,
  onClose,
}: {
  order: OrderDetailDto;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const saved = useOrderSaved();
  const services = useServices();
  const categories = useLinenCategories();
  const quote = usePriceQuote(open ? order.customer.id : undefined);
  const form = useForm<ItemsValues>({ resolver: zodResolver(orderItemsReplaceSchema) });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (!open) return;
    form.reset({
      version: order.version,
      items: order.items.map((i) => ({
        id: i.id,
        serviceId: i.service.id,
        linenCategoryId: i.linenCategory.id,
        qtyExpected: i.qtyExpected,
        weightKg: i.weightKg,
        notes: i.notes,
      })),
    });
  }, [open, order, form]);

  const locked = React.useMemo(
    () =>
      new Set(
        order.items
          .filter((i) => i.qtyCollected !== null || i.qtyReceived !== null)
          .map((i) => i.id),
      ),
    [order.items],
  );

  const save = useMutation({
    mutationFn: (body: ItemsValues) =>
      api<OrderDetailDto>(`/orders/${order.id}/items`, { method: 'PUT', body }),
    onSuccess: (o) => {
      saved(o);
      toast.success(t('orders.itemsSaved'));
      onClose();
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('orders.editItems')}</DialogTitle>
          <DialogDescription>{t('orders.editItemsDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="order-items"
          noValidate
          onSubmit={form.handleSubmit((v) => save.mutate({ ...v, version: order.version }))}
          className="max-h-[60vh] overflow-y-auto pr-1"
        >
          {open && services.data && categories.data && form.getValues('items') && (
            <OrderItemsEditor
              control={form.control as unknown as Control<ItemsForm>}
              register={form.register as never}
              errors={errors as never}
              services={services.data}
              categories={categories.data}
              quote={quote.data}
              isExpress={order.isExpress}
              currency={order.currency}
              lockedIds={locked}
            />
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="order-items" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ReportValues = z.input<typeof discrepancyCreateSchema>;
const REPORTABLE = ['DAMAGED', 'STAINED', 'LOST'] as const;

/** Reports damaged, stained or lost pieces on an order line. */
export function ReportDiscrepancyDialog({
  order,
  open,
  onClose,
}: {
  order: OrderDetailDto;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const saved = useOrderSaved();
  const counted = order.items.filter((i) => (i.qtyReceived ?? i.qtyCollected) !== null);
  const form = useForm<ReportValues>({
    resolver: zodResolver(discrepancyCreateSchema),
    defaultValues: { orderItemId: '', type: 'DAMAGED', quantity: 1, note: '' },
  });
  const { errors } = form.formState;
  const itemId = useWatch({ control: form.control, name: 'orderItemId' });
  const selected = counted.find((i) => i.id === itemId);
  const max = selected ? (selected.qtyReceived ?? selected.qtyCollected ?? 0) : undefined;

  React.useEffect(() => {
    if (open)
      form.reset({ orderItemId: counted[0]?.id ?? '', type: 'DAMAGED', quantity: 1, note: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open]);

  const save = useMutation({
    mutationFn: (body: ReportValues) =>
      api<OrderDetailDto>(`/orders/${order.id}/discrepancies`, { method: 'POST', body }),
    onSuccess: (o) => {
      saved(o);
      toast.success(t('discrepancies.reported'));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('discrepancies.reportTitle')}</DialogTitle>
          <DialogDescription>{t('discrepancies.reportDescription')}</DialogDescription>
        </DialogHeader>
        {counted.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('discrepancies.notCountedYet')}</p>
        ) : (
          <form
            id="report-discrepancy"
            noValidate
            className="grid gap-4"
            onSubmit={form.handleSubmit((v) => save.mutate({ ...v, note: v.note || null }))}
          >
            <Field
              label={t('orders.fields.item')}
              htmlFor="r-item"
              error={errors.orderItemId?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="orderItemId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {counted.map((i) => (
                          <SelectItem key={i.id} value={i.id}>
                            {i.linenCategory.name} · {i.service.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('discrepancies.fields.type')} htmlFor="r-type" required>
                {(control) => (
                  <Controller
                    control={form.control}
                    name="type"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {REPORTABLE.map((ty) => (
                            <SelectItem key={ty} value={ty}>
                              {t(`discrepancyType.${ty}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
              <Field
                label={t('discrepancies.fields.quantity')}
                htmlFor="r-qty"
                error={errors.quantity?.message}
                hint={max !== undefined ? t('discrepancies.maxHint', { count: max }) : undefined}
                required
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={max}
                  {...form.register('quantity', { valueAsNumber: true })}
                />
              </Field>
            </div>
            <Field label={t('orders.fields.note')} htmlFor="r-note" error={errors.note?.message}>
              <Textarea rows={2} {...form.register('note')} />
            </Field>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {counted.length > 0 && (
            <Button type="submit" form="report-discrepancy" loading={save.isPending}>
              {t('discrepancies.report')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
