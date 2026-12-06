import { zodResolver } from '@hookform/resolvers/zod';
import { goodsReceiptInputSchema, type PurchaseOrderDetailDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  BanIcon,
  CheckCircle2Icon,
  LockIcon,
  PackageCheckIcon,
  PencilIcon,
} from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { dateOnlyAsInstant } from '@/features/finance/money';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { PoStatusBadge } from './common';
import { useInventoryFormat } from './format';
import { PurchaseOrderFormDialog } from './purchase-order-form';
import { invalidateStock, invKeys } from './queries';
import { localizeMessage } from '@/lib/messages';

export function PurchaseOrderDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can, canAny } = useAuth();
  const f = useFormatters();
  const fmt = useInventoryFormat();
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [editOpen, setEditOpen] = React.useState(false);
  const [receiveOpen, setReceiveOpen] = React.useState(false);

  const query = useQuery({
    queryKey: invKeys.purchaseOrder(id),
    queryFn: ({ signal }) => api<PurchaseOrderDetailDto>(`/purchase-orders/${id}`, { signal }),
  });
  const po = query.data;

  const change = useMutation({
    mutationFn: (action: 'approve' | 'cancel' | 'close') =>
      api<PurchaseOrderDetailDto>(`/purchase-orders/${id}/${action}`, {
        method: 'POST',
        body: { version: po!.version },
      }),
    onSuccess: (updated, action) => {
      qc.setQueryData(invKeys.purchaseOrder(id), updated);
      void qc.invalidateQueries({ queryKey: invKeys.purchaseOrders });
      toast.success(t(`purchaseOrders.${action}Done`, { number: updated.poNumber }));
    },
  });
  const run = (action: 'approve' | 'cancel' | 'close') =>
    change.mutateAsync(action).catch((err: unknown) => {
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        toast.error(t('purchaseOrders.versionConflict'));
        void query.refetch();
      } else showApiError(err);
      throw err;
    });

  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  if (!po)
    return (
      <div className="grid gap-4" aria-busy>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );

  const canApprove = can('purchase_orders.approve');
  const canReceive =
    canAny(['purchase_orders.edit', 'inventory.create']) &&
    (po.status === 'APPROVED' || po.status === 'PARTIALLY_RECEIVED');
  const remaining = po.lines.some((l) => Number(l.quantityRemaining) > 0);

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/purchase-orders">
          <ArrowLeftIcon /> {t('purchaseOrders.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {po.poNumber} <PoStatusBadge status={po.status} />
          </span>
        }
        description={t('purchaseOrders.detailDescription', {
          supplier: po.supplier.name,
          branch: po.branch.name,
        })}
        actions={
          <>
            {po.status === 'DRAFT' && can('purchase_orders.edit') && (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <PencilIcon /> {t('purchaseOrders.edit')}
              </Button>
            )}
            {canApprove && (po.status === 'DRAFT' || po.status === 'APPROVED') && (
              <Button
                variant="outline"
                onClick={() =>
                  confirm({
                    title: t('purchaseOrders.cancelTitle', { number: po.poNumber }),
                    description: t('purchaseOrders.cancelDescription'),
                    destructive: true,
                    confirmLabel: t('purchaseOrders.cancelOrder'),
                    onConfirm: () => run('cancel'),
                  })
                }
              >
                <BanIcon /> {t('purchaseOrders.cancelOrder')}
              </Button>
            )}
            {canApprove && po.status === 'PARTIALLY_RECEIVED' && (
              <Button
                variant="outline"
                onClick={() =>
                  confirm({
                    title: t('purchaseOrders.closeTitle', { number: po.poNumber }),
                    description: t('purchaseOrders.closeDescription'),
                    confirmLabel: t('purchaseOrders.closeOrder'),
                    onConfirm: () => run('close'),
                  })
                }
              >
                <LockIcon /> {t('purchaseOrders.closeOrder')}
              </Button>
            )}
            {canApprove && po.status === 'DRAFT' && (
              <Button
                onClick={() =>
                  confirm({
                    title: t('purchaseOrders.approveTitle', { number: po.poNumber }),
                    description: t('purchaseOrders.approveDescription', {
                      total: f.money(po.total, 'TZS'),
                    }),
                    confirmLabel: t('purchaseOrders.approve'),
                    onConfirm: () => run('approve'),
                  })
                }
              >
                <CheckCircle2Icon /> {t('purchaseOrders.approve')}
              </Button>
            )}
            {canReceive && remaining && (
              <Button onClick={() => setReceiveOpen(true)}>
                <PackageCheckIcon /> {t('purchaseOrders.receive')}
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="grid min-w-0 gap-6">
          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t('inventory.fields.item')}</TableHead>
                    <TableHead className="text-right">
                      {t('purchaseOrders.fields.ordered')}
                    </TableHead>
                    <TableHead className="text-right">
                      {t('purchaseOrders.fields.receivedQty')}
                    </TableHead>
                    <TableHead className="text-right">{t('inventory.fields.unitCost')}</TableHead>
                    <TableHead className="text-right">
                      {t('purchaseOrders.fields.lineTotal')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {po.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        <div className="font-medium">{l.item.name}</div>
                        <div className="text-muted-foreground font-mono text-xs">{l.item.sku}</div>
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {fmt.qtyUnit(l.quantityOrdered, l.item.unit)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {fmt.qtyUnit(l.quantityReceived, l.item.unit)}
                        {Number(l.quantityRemaining) > 0 && po.status !== 'DRAFT' && (
                          <span className="text-muted-foreground block text-xs">
                            {t('purchaseOrders.remaining', {
                              value: fmt.qtyUnit(l.quantityRemaining, l.item.unit),
                            })}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {fmt.unitCost(l.unitCost)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(l.lineTotal, 'TZS')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <tfoot className="bg-muted/40 border-t">
                  <TableRow className="font-medium">
                    <TableCell colSpan={4}>{t('purchaseOrders.fields.total')}</TableCell>
                    <TableCell className="tabular text-right">{f.money(po.total, 'TZS')}</TableCell>
                  </TableRow>
                </tfoot>
              </Table>
            </div>
          </Card>

          <section className="grid gap-3" aria-labelledby="po-receipts">
            <h2 id="po-receipts" className="text-base font-semibold">
              {t('purchaseOrders.receipts')}
            </h2>
            {po.receipts.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('purchaseOrders.noReceipts')}</p>
            ) : (
              po.receipts.map((r) => (
                <Card key={r.id}>
                  <CardHeader className="flex-row items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">{r.receiptNumber}</CardTitle>
                      <p className="text-muted-foreground text-xs">
                        {f.dateTime(r.receivedAt)}
                        {r.receivedBy && ` · ${r.receivedBy.name}`}
                        {r.supplierRef &&
                          ` · ${t('purchaseOrders.supplierRefValue', { ref: r.supplierRef })}`}
                      </p>
                    </div>
                    <span className="tabular text-sm font-medium">{f.money(r.value, 'TZS')}</span>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm">
                      {r.lines.map((l) => (
                        <li key={l.lineId} className="flex justify-between gap-3 py-0.5">
                          <span>{l.item.name}</span>
                          <span className="tabular text-muted-foreground">
                            {fmt.qtyUnit(l.quantity, l.item.unit)} × {fmt.unitCost(l.unitCost)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {r.notes && <p className="text-muted-foreground mt-2 text-xs">{r.notes}</p>}
                  </CardContent>
                </Card>
              ))
            )}
          </section>
        </div>

        <Card className="h-fit">
          <CardContent className="grid gap-3 text-sm">
            <Info label={t('purchaseOrders.fields.supplier')}>
              {po.supplier.name}
              <span className="text-muted-foreground ml-1.5 font-mono text-xs">
                {po.supplier.code}
              </span>
            </Info>
            <Info label={t('purchaseOrders.fields.branch')}>{po.branch.name}</Info>
            <Info label={t('purchaseOrders.fields.orderDate')}>
              {f.date(dateOnlyAsInstant(po.orderDate))}
            </Info>
            <Info label={t('purchaseOrders.fields.expectedDate')}>
              {po.expectedDate ? f.date(dateOnlyAsInstant(po.expectedDate)) : '—'}
            </Info>
            <Info label={t('purchaseOrders.fields.received')}>
              {f.money(po.receivedValue, 'TZS')}
            </Info>
            {po.createdBy && (
              <Info label={t('purchaseOrders.fields.createdBy')}>{po.createdBy.name}</Info>
            )}
            {po.approvedBy && (
              <Info label={t('purchaseOrders.fields.approvedBy')}>
                {po.approvedBy.name}
                {po.approvedAt && (
                  <span className="text-muted-foreground block text-xs">
                    {f.dateTime(po.approvedAt)}
                  </span>
                )}
              </Info>
            )}
            {po.cancelledAt && (
              <Info label={t('purchaseOrders.fields.cancelledAt')}>
                {f.dateTime(po.cancelledAt)}
              </Info>
            )}
            {po.notes && <Info label={t('purchaseOrders.fields.notes')}>{po.notes}</Info>}
          </CardContent>
        </Card>
      </div>

      <PurchaseOrderFormDialog open={editOpen} order={po} onClose={() => setEditOpen(false)} />
      <ReceiveDialog order={receiveOpen ? po : null} onClose={() => setReceiveOpen(false)} />
      {dialog}
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <div>{children}</div>
    </div>
  );
}

// ── Goods receipt ─────────────────────────────────────────────────────────

/** One input per open line; blank lines are left out of the receipt. */
const receiveForm = z.object({
  supplierRef: z.string().trim().max(60),
  notes: z.string().trim().max(500),
  quantities: z.record(
    z.string(),
    z
      .string()
      .trim()
      .regex(/^(\d{1,11}(\.\d{1,3})?)?$/, 'Enter a quantity with up to 3 decimal places'),
  ),
});
type ReceiveValues = z.input<typeof receiveForm>;

function ReceiveDialog({
  order,
  onClose,
}: {
  order: PurchaseOrderDetailDto | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(order)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        {order && <ReceiveForm key={order.version} order={order} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ReceiveForm({ order, onClose }: { order: PurchaseOrderDetailDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fmt = useInventoryFormat();
  const open = order.lines.filter((l) => Number(l.quantityRemaining) > 0);
  const form = useForm<ReceiveValues>({
    resolver: zodResolver(receiveForm),
    defaultValues: {
      supplierRef: '',
      notes: '',
      quantities: Object.fromEntries(open.map((l) => [l.id, ''])),
    },
  });
  const { errors } = form.formState;
  const [formError, setFormError] = React.useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: z.input<typeof goodsReceiptInputSchema>) =>
      api<PurchaseOrderDetailDto>(`/purchase-orders/${order.id}/receipts`, {
        method: 'POST',
        body,
      }),
    onSuccess: (updated) => {
      qc.setQueryData(invKeys.purchaseOrder(order.id), updated);
      invalidateStock(qc);
      const receipt = updated.receipts[updated.receipts.length - 1];
      toast.success(
        t('purchaseOrders.receivedDone', { number: receipt?.receiptNumber ?? updated.poNumber }),
      );
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'OVER_RECEIPT')
        setFormError(t('purchaseOrders.overReceipt'));
      else if (err instanceof ApiError && err.code === 'PO_INVALID_STATE')
        setFormError(t('purchaseOrders.invalidState'));
      else if (err instanceof ApiError && err.code === 'VERSION_CONFLICT')
        setFormError(t('purchaseOrders.versionConflict'));
      else showApiError(err, form);
    },
  });

  const submit = form.handleSubmit((v) => {
    setFormError(null);
    const lines = open
      .map((l) => ({ lineId: l.id, quantity: (v.quantities[l.id] ?? '').trim() }))
      .filter((l) => l.quantity !== '' && Number(l.quantity) > 0);
    const over = open.find((l) => Number(v.quantities[l.id] || 0) > Number(l.quantityRemaining));
    if (!lines.length) {
      setFormError(t('purchaseOrders.receiveNothing'));
      return;
    }
    if (over) {
      setFormError(t('purchaseOrders.overReceiptLine', { item: over.item.name }));
      return;
    }
    const parsed = goodsReceiptInputSchema.safeParse({
      supplierRef: v.supplierRef,
      notes: v.notes,
      lines,
    });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]
          ? localizeMessage(parsed.error.issues[0].message)
          : t('errors.generic'),
      );
      return;
    }
    save.mutate({ supplierRef: v.supplierRef, notes: v.notes, lines });
  });

  const fillRemaining = () => {
    for (const l of open) form.setValue(`quantities.${l.id}`, l.quantityRemaining);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('purchaseOrders.receiveTitle', { number: order.poNumber })}</DialogTitle>
        <DialogDescription>{t('purchaseOrders.receiveDescription')}</DialogDescription>
      </DialogHeader>
      <form id="receive-form" className="grid gap-4" noValidate onSubmit={submit}>
        <fieldset className="grid gap-2">
          <div className="flex items-center justify-between">
            <legend className="text-sm font-medium">{t('purchaseOrders.lines')}</legend>
            <Button type="button" variant="ghost" size="sm" onClick={fillRemaining}>
              {t('purchaseOrders.receiveAll')}
            </Button>
          </div>
          <ul className="divide-y rounded-lg border">
            {open.map((l) => {
              const err = errors.quantities?.[l.id]?.message;
              return (
                <li key={l.id} className="grid gap-2 p-3 sm:grid-cols-[1fr_10rem] sm:items-center">
                  <label htmlFor={`receive-${l.id}`} className="text-sm">
                    <span className="block font-medium">{l.item.name}</span>
                    <span className="text-muted-foreground block text-xs">
                      {t('purchaseOrders.remaining', {
                        value: fmt.qtyUnit(l.quantityRemaining, l.item.unit),
                      })}
                    </span>
                  </label>
                  <div className="grid gap-1">
                    <div className="relative">
                      <Input
                        id={`receive-${l.id}`}
                        inputMode="decimal"
                        autoComplete="off"
                        className="pr-12"
                        aria-invalid={err ? true : undefined}
                        {...form.register(`quantities.${l.id}`)}
                      />
                      <span className="text-muted-foreground pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs">
                        {t(`inventory.unit.${l.item.unit}`)}
                      </span>
                    </div>
                    {err && <p className="text-destructive text-xs">{err}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('purchaseOrders.fields.supplierRef')}
            htmlFor="receive-ref"
            error={errors.supplierRef?.message}
            hint={t('purchaseOrders.supplierRefHint')}
          >
            <Input {...form.register('supplierRef')} />
          </Field>
          <Field
            label={t('purchaseOrders.fields.notes')}
            htmlFor="receive-notes"
            error={errors.notes?.message}
          >
            <Input {...form.register('notes')} />
          </Field>
        </div>
        {formError && (
          <p
            role="alert"
            className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm"
          >
            {formError}
          </p>
        )}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="receive-form" loading={save.isPending}>
          {t('purchaseOrders.receiveSubmit')}
        </Button>
      </DialogFooter>
    </>
  );
}
