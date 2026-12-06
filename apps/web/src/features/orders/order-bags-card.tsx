import { zodResolver } from '@hookform/resolvers/zod';
import {
  orderBagCreateSchema,
  orderBagUpdateSchema,
  TERMINAL_STATUSES,
  type OrderBagDto,
  type OrderDetailDto,
  type ScanEventDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HistoryIcon, PackageIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { PrintPdfButton } from '@/features/scanning/print-button';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

/** Bags of an order with their tags, the last place each was scanned, and the scan trail. */
export function OrderBagsCard({ order }: { order: OrderDetailDto }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<OrderBagDto | null>(null);
  const [showTrail, setShowTrail] = React.useState(false);
  const canEdit = can('orders.edit') && !TERMINAL_STATUSES.includes(order.status);

  const remove = useMutation({
    mutationFn: (bag: OrderBagDto) =>
      api<OrderDetailDto>(`/orders/${order.id}/bags/${bag.id}`, { method: 'DELETE' }),
    onSuccess: (updated) => {
      qc.setQueryData(opsKeys.order(order.id), updated);
      toast.success(t('scanning.bags.removed'));
    },
  });

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>{t('scanning.bags.title')}</CardTitle>
          <CardDescription>{t('scanning.bags.description')}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintPdfButton
            path={`/orders/${order.id}/labels.pdf`}
            fileName={`${order.orderNumber}-labels.pdf`}
            size="sm"
          >
            {t('scanning.bags.print')}
          </PrintPdfButton>
          {canEdit && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <PlusIcon /> {t('scanning.bags.add')}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {order.bags.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('scanning.bags.empty')}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {order.bags.map((bag) => (
              <li key={bag.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <PackageIcon className="text-muted-foreground size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-mono font-medium">{bag.code}</p>
                  <p className="text-muted-foreground text-xs">
                    {[
                      bag.label,
                      bag.pieceCount != null
                        ? t('logistics.pieces', { count: bag.pieceCount })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || t('scanning.bags.noDetails')}
                  </p>
                </div>
                {bag.lastCheckpoint ? (
                  <Badge variant="info" title={f.dateTime(bag.lastScannedAt)}>
                    {t(`scanning.checkpoints.${bag.lastCheckpoint}`)}
                  </Badge>
                ) : (
                  <Badge variant="outline">{t('scanning.neverScanned')}</Badge>
                )}
                {canEdit && (
                  <div className="flex gap-1">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('scanning.bags.edit', { code: bag.code })}
                      onClick={() => setEditing(bag)}
                    >
                      <PencilIcon />
                    </Button>
                    {!bag.lastCheckpoint && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('scanning.bags.remove', { code: bag.code })}
                        onClick={() =>
                          confirm({
                            title: t('scanning.bags.removeTitle', { code: bag.code }),
                            description: t('scanning.bags.removeDescription'),
                            destructive: true,
                            confirmLabel: t('scanning.bags.removeConfirm'),
                            onConfirm: () =>
                              remove.mutateAsync(bag).catch((err: unknown) => showApiError(err)),
                          })
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          aria-expanded={showTrail}
          onClick={() => setShowTrail((s) => !s)}
        >
          <HistoryIcon />
          {showTrail ? t('scanning.trail.hide') : t('scanning.trail.show')}
        </Button>
        {showTrail && <ScanTrail orderId={order.id} />}
      </CardContent>
      <AddBagsDialog order={order} open={adding} onClose={() => setAdding(false)} />
      <EditBagDialog order={order} bag={editing} onClose={() => setEditing(null)} />
      {dialog}
    </Card>
  );
}

function ScanTrail({ orderId }: { orderId: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const query = useQuery({
    queryKey: [...opsKeys.order(orderId), 'scans'],
    queryFn: ({ signal }) =>
      api<{ data: ScanEventDto[] }>(`/orders/${orderId}/scans`, { signal }).then((r) => r.data),
  });
  if (query.isPending)
    return <p className="text-muted-foreground text-sm">{t('common.loading')}</p>;
  if (query.isError) return <p className="text-destructive text-sm">{t('errors.loadFailed')}</p>;
  if (query.data.length === 0)
    return <p className="text-muted-foreground text-sm">{t('scanning.trail.empty')}</p>;
  return (
    <ol className="grid gap-2 text-sm" aria-label={t('scanning.trail.label')}>
      {query.data.map((e) => (
        <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span>
            <span className="font-mono">{e.code}</span> ·{' '}
            {t(`scanning.checkpoints.${e.checkpoint}`)}
          </span>
          <span className="text-muted-foreground text-xs">
            {f.dateTime(e.scannedAt)}
            {e.scannedBy ? ` · ${e.scannedBy.name}` : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

type AddValues = z.input<typeof orderBagCreateSchema>;

function AddBagsDialog({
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
  const form = useForm<AddValues>({
    resolver: zodResolver(orderBagCreateSchema),
    defaultValues: { count: 1, label: '' },
  });
  const { errors } = form.formState;
  const add = useMutation({
    mutationFn: (values: AddValues) =>
      api<OrderDetailDto>(`/orders/${order.id}/bags`, {
        method: 'POST',
        body: { ...values, label: values.label?.trim() || undefined },
      }),
    onSuccess: (updated, values) => {
      qc.setQueryData(opsKeys.order(order.id), updated);
      toast.success(t('scanning.bags.added', { count: values.count }));
      form.reset();
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('scanning.bags.addTitle')}</DialogTitle>
          <DialogDescription>
            {t('scanning.bags.addDescription', { order: order.orderNumber })}
          </DialogDescription>
        </DialogHeader>
        <form
          id="add-bags"
          className="grid gap-4"
          noValidate
          onSubmit={form.handleSubmit((v) => add.mutate(v))}
        >
          <Field label={t('scanning.bags.count')} htmlFor="bag-count" error={errors.count?.message}>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={50}
              className="h-11"
              {...form.register('count', { valueAsNumber: true })}
            />
          </Field>
          <Field
            label={t('scanning.bags.label')}
            htmlFor="bag-label"
            error={errors.label?.message}
            hint={t('scanning.bags.labelHint')}
          >
            <Input className="h-11" maxLength={60} {...form.register('label')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="add-bags" loading={add.isPending}>
            {t('scanning.bags.addConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type EditValues = { label: string; pieceCount: number | null };

function EditBagDialog({
  order,
  bag,
  onClose,
}: {
  order: OrderDetailDto;
  bag: OrderBagDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={Boolean(bag)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('scanning.bags.editTitle', { code: bag?.code ?? '' })}</DialogTitle>
          <DialogDescription>{t('scanning.bags.editDescription')}</DialogDescription>
        </DialogHeader>
        {bag && <EditBagForm key={bag.id} order={order} bag={bag} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditBagForm({
  order,
  bag,
  onClose,
}: {
  order: OrderDetailDto;
  bag: OrderBagDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<EditValues>({
    defaultValues: { label: bag.label ?? '', pieceCount: bag.pieceCount },
  });
  const save = useMutation({
    mutationFn: (values: EditValues) => {
      const body = orderBagUpdateSchema.parse({
        label: values.label,
        pieceCount: Number.isFinite(values.pieceCount) ? values.pieceCount : null,
      });
      return api<OrderDetailDto>(`/orders/${order.id}/bags/${bag.id}`, { method: 'PATCH', body });
    },
    onSuccess: (updated) => {
      qc.setQueryData(opsKeys.order(order.id), updated);
      toast.success(t('scanning.bags.saved'));
      onClose();
    },
    onError: (err) => showApiError(err),
  });
  return (
    <>
      <form
        id="edit-bag"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field label={t('scanning.bags.label')} htmlFor="edit-bag-label">
          <Input className="h-11" maxLength={60} {...form.register('label')} />
        </Field>
        <Field
          label={t('scanning.bags.pieces')}
          htmlFor="edit-bag-pieces"
          hint={t('scanning.bags.piecesHint')}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            className="h-11"
            {...form.register('pieceCount', { valueAsNumber: true })}
          />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="edit-bag" loading={save.isPending}>
          {t('common.saveChanges')}
        </Button>
      </DialogFooter>
    </>
  );
}
