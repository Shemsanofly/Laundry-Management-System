import { localizeMessage } from '@/lib/messages';
import {
  CANCELLABLE_STATUSES,
  CHECKPOINT_REACHED,
  COUNT_CHECKPOINTS,
  COUNT_REQUIRED_FOR,
  FREELY_CANCELLABLE_STATUSES,
  HOLDABLE_STATUSES,
  ITEM_EDITABLE_STATUSES,
  ORDER_TRANSITIONS,
  TERMINAL_STATUSES,
  type CountCheckpoint,
  type DiscrepancyDto,
  type OrderDetailDto,
  type OrderStatus,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  FileDownIcon,
  ListOrderedIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
  XCircleIcon,
  ZapIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import {
  DiscrepancyStatusBadge,
  OrderStatusBadge,
  PriorityBadge,
  RunStatusBadge,
  StopStatusBadge,
} from '@/features/ops/badges';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import {
  CountsDialog,
  EditDetailsDialog,
  EditItemsDialog,
  ReasonDialog,
  ReportDiscrepancyDialog,
  type CountsMode,
} from './order-dialogs';
import { StopProof } from '@/features/logistics/stop-proof';
import { PrintPdfButton } from '@/features/scanning/print-button';
import { OrderBagsCard } from './order-bags-card';
import { handleOrderError, useOrder } from './order-helpers';
import { ResolveDiscrepancyDialog } from './resolve-discrepancy-dialog';

type Panel = 'details' | 'items' | 'report' | 'hold' | 'cancel' | null;

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const order = useOrder(id);

  if (order.isError)
    return (
      <>
        <BackLink />
        <ErrorState
          error={order.error}
          onRetry={() => void order.refetch()}
          className="bg-card rounded-xl border"
        />
      </>
    );
  if (!order.data)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label={t('common.loading')}>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  return <OrderDetail order={order.data} />;
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Button asChild variant="ghost" size="sm" className="mb-3">
      <Link to="/orders">
        <ArrowLeftIcon /> {t('orders.backToOrders')}
      </Link>
    </Button>
  );
}

function OrderDetail({ order }: { order: OrderDetailDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [panel, setPanel] = React.useState<Panel>(null);
  const [counts, setCounts] = React.useState<CountsMode | null>(null);
  const [resolving, setResolving] = React.useState<DiscrepancyDto | null>(null);
  const [downloading, setDownloading] = React.useState(false);

  const status = order.status;
  const effective: OrderStatus = status === 'ON_HOLD' ? (order.statusBeforeHold ?? status) : status;
  const closed = TERMINAL_STATUSES.includes(status);
  const canEdit = can('orders.edit');

  const saved = (o: OrderDetailDto) => {
    qc.setQueryData(opsKeys.order(o.id), o);
    invalidateOperations(qc);
  };

  const transition = useMutation({
    mutationFn: (to: OrderStatus) =>
      api<OrderDetailDto>(`/orders/${order.id}/transition`, {
        method: 'POST',
        body: { to, version: order.version },
      }),
    onSuccess: (o) => {
      saved(o);
      toast.success(
        t('orders.moved', { number: o.orderNumber, status: t(`orderStatus.${o.status}`) }),
      );
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  const hold = useMutation({
    mutationFn: (reason: string) =>
      api<OrderDetailDto>(`/orders/${order.id}/hold`, {
        method: 'POST',
        body: { version: order.version, reason },
      }),
    onSuccess: (o) => {
      saved(o);
      toast.success(t('orders.held'));
      setPanel(null);
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  const resume = useMutation({
    mutationFn: () =>
      api<OrderDetailDto>(`/orders/${order.id}/resume`, {
        method: 'POST',
        body: { version: order.version },
      }),
    onSuccess: (o) => {
      saved(o);
      toast.success(t('orders.resumed'));
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  const cancel = useMutation({
    mutationFn: (reason: string) =>
      api<OrderDetailDto>(`/orders/${order.id}/cancel`, {
        method: 'POST',
        body: { version: order.version, reason },
      }),
    onSuccess: (o) => {
      saved(o);
      toast.success(t('orders.cancelled'));
      setPanel(null);
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
  });

  const remove = useMutation({
    mutationFn: () => api(`/orders/${order.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: opsKeys.order(order.id) });
      invalidateOperations(qc);
      toast.success(t('orders.deleted', { number: order.orderNumber }));
      navigate('/orders');
    },
    onError: (err) => showApiError(err),
  });

  // Moves offered: the workflow table, limited to what this user may do.
  const moves = canEdit
    ? ORDER_TRANSITIONS[status].filter((to) => {
        if (COUNT_REQUIRED_FOR[to] && !can('linen_tracking.create')) return false;
        if (to === 'COMPLETED' && !order.invoice && !can('orders.approve')) return false;
        return true;
      })
    : [];
  const move = (to: OrderStatus) => {
    if (COUNT_REQUIRED_FOR[to]) setCounts({ kind: 'transition', to });
    else transition.mutate(to);
  };

  const canHold = canEdit && HOLDABLE_STATUSES.includes(status);
  const canCancel =
    canEdit &&
    CANCELLABLE_STATUSES.includes(effective) &&
    !order.invoice &&
    (FREELY_CANCELLABLE_STATUSES.includes(effective) || can('orders.approve'));
  const canEditDetails = canEdit && !closed;
  const canEditItems = canEdit && ITEM_EDITABLE_STATUSES.includes(status);
  const correctable: CountCheckpoint[] =
    can('linen_tracking.approve') && !order.invoice
      ? COUNT_CHECKPOINTS.filter(
          (c) =>
            CHECKPOINT_REACHED[c].includes(effective) &&
            order.items.some((i) =>
              c === 'COLLECTED'
                ? i.qtyCollected !== null
                : c === 'RECEIVED'
                  ? i.qtyReceived !== null
                  : i.qtyDelivered !== null,
            ),
        )
      : [];
  const canReport =
    can('linen_tracking.create') &&
    status !== 'CANCELLED' &&
    order.items.some((i) => (i.qtyReceived ?? i.qtyCollected) !== null);
  const canDelete =
    can('orders.delete') &&
    (status === 'SCHEDULED_COLLECTION' || status === 'CANCELLED') &&
    !order.invoice &&
    order.stops.length === 0;

  const downloadNote = async () => {
    setDownloading(true);
    try {
      await download(
        `/orders/${order.id}/delivery-note.pdf`,
        undefined,
        `${order.orderNumber}.pdf`,
      );
    } catch (err) {
      showApiError(err);
    } finally {
      setDownloading(false);
    }
  };

  const hasMenu =
    canEditDetails ||
    canEditItems ||
    correctable.length > 0 ||
    canReport ||
    canHold ||
    canCancel ||
    canDelete;

  return (
    <>
      <BackLink />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular">{order.orderNumber}</span>
            <OrderStatusBadge status={status} />
            <PriorityBadge priority={order.priority} />
            {order.isExpress && (
              <Badge variant="warning">
                <ZapIcon className="size-3" /> {t('orders.express')}
              </Badge>
            )}
            {order.isOverdue && <Badge variant="destructive">{t('orders.overdue')}</Badge>}
          </span>
        }
        description={
          <>
            {can('customers.view') ? (
              <Link to={`/customers/${order.customer.id}`} className="hover:underline">
                {order.customer.name}
              </Link>
            ) : (
              order.customer.name
            )}
            {' · '}
            {order.branch.name}
            {status === 'ON_HOLD' && order.statusBeforeHold && (
              <> · {t('orders.heldFrom', { status: t(`orderStatus.${order.statusBeforeHold}`) })}</>
            )}
          </>
        }
        actions={
          <>
            {status === 'ON_HOLD' && canEdit && (
              <Button onClick={() => resume.mutate()} loading={resume.isPending}>
                <PlayIcon /> {t('orders.resume')}
              </Button>
            )}
            {moves.map((to, i) => (
              <Button
                key={to}
                variant={i === 0 ? 'default' : 'outline'}
                onClick={() => move(to)}
                loading={transition.isPending && transition.variables === to}
                disabled={transition.isPending}
              >
                {COUNT_REQUIRED_FOR[to] ? <ClipboardCheckIcon /> : <ChevronRightIcon />}
                {t('orders.moveTo', { status: t(`orderStatus.${to}`) })}
              </Button>
            ))}
            <Button variant="outline" onClick={() => void downloadNote()} loading={downloading}>
              <FileDownIcon /> {t('orders.deliveryNote')}
            </Button>
            {order.stops.some((s) => s.type === 'COLLECTION' && s.status === 'COMPLETED') && (
              <PrintPdfButton
                path={`/orders/${order.id}/collection-receipt.pdf`}
                fileName={`${order.orderNumber}-collection.pdf`}
              >
                {t('scanning.collectionReceipt')}
              </PrintPdfButton>
            )}
            {hasMenu && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label={t('common.moreActions')}>
                    <MoreHorizontalIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  {canEditDetails && (
                    <DropdownMenuItem onSelect={() => setPanel('details')}>
                      <PencilIcon /> {t('orders.editDetails')}
                    </DropdownMenuItem>
                  )}
                  {canEditItems && (
                    <DropdownMenuItem onSelect={() => setPanel('items')}>
                      <ListOrderedIcon /> {t('orders.editItems')}
                    </DropdownMenuItem>
                  )}
                  {canReport && (
                    <DropdownMenuItem onSelect={() => setPanel('report')}>
                      <AlertTriangleIcon /> {t('discrepancies.report')}
                    </DropdownMenuItem>
                  )}
                  {correctable.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>{t('orders.correctCounts')}</DropdownMenuLabel>
                      {correctable.map((c) => (
                        <DropdownMenuItem
                          key={c}
                          onSelect={() => setCounts({ kind: 'correction', checkpoint: c })}
                        >
                          <ClipboardCheckIcon /> {t(`countCheckpoint.${c}`)}
                        </DropdownMenuItem>
                      ))}
                    </>
                  )}
                  {(canHold || canCancel || canDelete) && <DropdownMenuSeparator />}
                  {canHold && (
                    <DropdownMenuItem onSelect={() => setPanel('hold')}>
                      <PauseIcon /> {t('orders.hold')}
                    </DropdownMenuItem>
                  )}
                  {canCancel && (
                    <DropdownMenuItem
                      onSelect={() => setPanel('cancel')}
                      className="text-destructive focus:text-destructive"
                    >
                      <XCircleIcon /> {t('orders.cancel')}
                    </DropdownMenuItem>
                  )}
                  {canDelete && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() =>
                        confirm({
                          title: t('orders.deleteTitle', { number: order.orderNumber }),
                          description: t('orders.deleteDescription'),
                          destructive: true,
                          confirmLabel: t('common.delete'),
                          onConfirm: () => remove.mutateAsync(),
                        })
                      }
                    >
                      <Trash2Icon /> {t('common.delete')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {status === 'CANCELLED' && order.cancelReason && (
        <p
          role="status"
          className="border-destructive/30 bg-destructive/5 text-destructive mb-6 rounded-lg border px-4 py-3 text-sm"
        >
          {t('orders.cancelledBecause', { reason: order.cancelReason })}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.items')}</CardTitle>
              {order.priceList && (
                <CardDescription>
                  {t('orders.pricedFrom', { name: order.priceList.name })}
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">{t('orders.fields.item')}</TableHead>
                    <TableHead className="text-right">{t('orders.fields.expected')}</TableHead>
                    <TableHead className="text-right">{t('orders.fields.collected')}</TableHead>
                    <TableHead className="text-right">{t('orders.fields.received')}</TableHead>
                    <TableHead className="text-right">{t('orders.fields.delivered')}</TableHead>
                    <TableHead className="text-right">{t('orders.fields.weight')}</TableHead>
                    <TableHead className="text-right">{t('orders.fields.unitPrice')}</TableHead>
                    <TableHead className="pr-6 text-right">
                      {t('orders.fields.lineTotal')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="whitespace-normal pl-6">
                        <span className="font-medium">{i.linenCategory.name}</span>
                        <span className="text-muted-foreground block text-xs">
                          {i.service.name} · {t(`pricingUnit.${i.unit}`)}
                        </span>
                      </TableCell>
                      <TableCell className="tabular text-right">{i.qtyExpected}</TableCell>
                      <CountCell value={i.qtyCollected} />
                      <CountCell value={i.qtyReceived} reference={i.qtyCollected} />
                      <CountCell value={i.qtyDelivered} reference={i.qtyReceived} />
                      <TableCell className="tabular text-right">
                        {i.weightKg ? (
                          `${i.weightKg} kg`
                        ) : i.unit === 'KG' ? (
                          <span className="dark:text-warning text-[oklch(0.5_0.12_65)]">
                            {t('orders.notWeighed')}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(i.unitPrice, order.currency)}
                      </TableCell>
                      <TableCell className="tabular pr-6 text-right font-medium">
                        {f.money(i.lineTotal, order.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={7} className="pl-6 text-right font-medium">
                      {order.isExpress ? t('orders.subtotalExpress') : t('orders.subtotal')}
                    </TableCell>
                    <TableCell className="tabular pr-6 text-right text-base font-semibold">
                      {f.money(order.subtotal, order.currency)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <OrderBagsCard order={order} />

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>{t('discrepancies.title')}</CardTitle>
                <CardDescription>{t('discrepancies.orderDescription')}</CardDescription>
              </div>
              {canReport && (
                <Button variant="outline" size="sm" onClick={() => setPanel('report')}>
                  <AlertTriangleIcon /> {t('discrepancies.report')}
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {order.discrepancies.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('discrepancies.noneOnOrder')}</p>
              ) : (
                <ul className="divide-y">
                  {order.discrepancies.map((d) => (
                    <li
                      key={d.id}
                      className="flex flex-wrap items-start justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          {t('discrepancies.summary', {
                            count: d.quantity,
                            type: t(`discrepancyType.${d.type}`),
                          })}
                          <DiscrepancyStatusBadge status={d.status} />
                          {d.isAutomatic && (
                            <Badge variant="outline">{t('discrepancies.automatic')}</Badge>
                          )}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {[
                            d.item?.label,
                            d.checkpoint && t(`countCheckpoint.${d.checkpoint}`),
                            f.dateTime(d.createdAt),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {d.note && <p className="mt-1 text-sm">{d.note}</p>}
                        {d.resolution && (
                          <p className="text-muted-foreground mt-1 text-sm">
                            {t('discrepancies.resolutionLabel', { text: d.resolution })}
                          </p>
                        )}
                      </div>
                      {d.status === 'OPEN' && can('linen_tracking.approve') && (
                        <Button variant="outline" size="sm" onClick={() => setResolving(d)}>
                          {t('discrepancies.resolve')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.history')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="relative space-y-4 border-l pl-5">
                {[...order.history].reverse().map((h) => (
                  <li key={h.id} className="relative">
                    <span
                      className="bg-primary ring-card absolute -left-[25px] top-1.5 size-2 rounded-full ring-4"
                      aria-hidden
                    />
                    <p className="text-sm">
                      {h.fromStatus
                        ? t('orders.historyMove', {
                            from: t(`orderStatus.${h.fromStatus}`),
                            to: t(`orderStatus.${h.toStatus}`),
                          })
                        : t('orders.historyCreated', { status: t(`orderStatus.${h.toStatus}`) })}
                    </p>
                    {h.note && (
                      <p className="text-muted-foreground text-sm">{localizeMessage(h.note)}</p>
                    )}
                    <p className="text-muted-foreground text-xs">
                      {h.actor?.name ?? t('orders.system')} · {f.dateTime(h.createdAt)}
                    </p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.summary')}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm">
                <Fact label={t('orders.fields.location')}>{order.location?.name ?? '—'}</Fact>
                <Fact label={t('orders.fields.customerReference')}>
                  {order.customerReference ?? '—'}
                </Fact>
                <Fact label={t('orders.fields.pieces')}>{f.number(order.pieces)}</Fact>
                <Fact label={t('orders.fields.collectionDate')}>
                  {f.dateTime(order.collectionDate)}
                </Fact>
                <Fact label={t('orders.fields.dueAt')}>
                  <span className={cn(order.isOverdue && 'text-destructive font-medium')}>
                    {f.dateTime(order.dueAt)}
                  </span>
                </Fact>
                <Fact label={t('orders.fields.receivedAt')}>{f.dateTime(order.receivedAt)}</Fact>
                <Fact label={t('orders.fields.deliveredAt')}>{f.dateTime(order.deliveredAt)}</Fact>
                {order.completedAt && (
                  <Fact label={t('orders.fields.completedAt')}>
                    {f.dateTime(order.completedAt)}
                  </Fact>
                )}
                <Fact label={t('orders.fields.invoice')}>
                  {order.invoice ? (
                    can('invoices.view') ? (
                      <Link
                        to={`/invoices/${order.invoice.id}`}
                        className="text-primary hover:underline"
                      >
                        {order.invoice.invoiceNumber ?? t('orders.draftInvoice')}
                      </Link>
                    ) : (
                      (order.invoice.invoiceNumber ?? t('orders.draftInvoice'))
                    )
                  ) : (
                    t('orders.notInvoiced')
                  )}
                </Fact>
                <Fact label={t('orders.fields.created')}>{f.dateTime(order.createdAt)}</Fact>
              </dl>
              {order.notes && (
                <div className="mt-4 border-t pt-3">
                  <p className="text-muted-foreground mb-1 text-xs">{t('orders.fields.notes')}</p>
                  <p className="whitespace-pre-line text-sm">{order.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.logistics')}</CardTitle>
            </CardHeader>
            <CardContent>
              {order.stops.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('orders.noStops')}</p>
              ) : (
                <ul className="divide-y">
                  {order.stops.map((s) => (
                    <li key={s.id} className="grid gap-1 py-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {can('logistics.view') || can('logistics.view_assigned') ? (
                          <Link
                            to={`/logistics/runs/${s.runId}`}
                            className="tabular font-medium hover:underline"
                          >
                            {s.runNumber}
                          </Link>
                        ) : (
                          <span className="tabular font-medium">{s.runNumber}</span>
                        )}
                        <RunStatusBadge status={s.runStatus} />
                      </div>
                      <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                        {t(`stopType.${s.type}`)} · {f.date(s.scheduledDate)} · {s.driver.name}
                        <StopStatusBadge status={s.status} />
                      </p>
                      {s.recipientName && (
                        <p className="text-xs">
                          {t('orders.receivedBy', { name: s.recipientName })}
                        </p>
                      )}
                      {s.failureReason && (
                        <p className="text-destructive text-xs">{s.failureReason}</p>
                      )}
                      <StopProof stop={s} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <p className="text-muted-foreground text-xs">
            {t('orders.versionInfo', { version: order.version, time: f.relative(order.updatedAt) })}
          </p>
        </div>
      </div>

      <CountsDialog order={order} mode={counts} onClose={() => setCounts(null)} />
      <EditDetailsDialog order={order} open={panel === 'details'} onClose={() => setPanel(null)} />
      <EditItemsDialog order={order} open={panel === 'items'} onClose={() => setPanel(null)} />
      <ReportDiscrepancyDialog
        order={order}
        open={panel === 'report'}
        onClose={() => setPanel(null)}
      />
      <ReasonDialog
        open={panel === 'hold'}
        title={t('orders.holdTitle', { number: order.orderNumber })}
        description={t('orders.holdDescription')}
        confirmLabel={t('orders.hold')}
        maxLength={500}
        pending={hold.isPending}
        onSubmit={(reason) => hold.mutate(reason)}
        onClose={() => setPanel(null)}
      />
      <ReasonDialog
        open={panel === 'cancel'}
        title={t('orders.cancelTitle', { number: order.orderNumber })}
        description={t('orders.cancelDescription')}
        confirmLabel={t('orders.cancel')}
        destructive
        maxLength={255}
        pending={cancel.isPending}
        onSubmit={(reason) => cancel.mutate(reason)}
        onClose={() => setPanel(null)}
      />
      <ResolveDiscrepancyDialog discrepancy={resolving} onClose={() => setResolving(null)} />
      {dialog}
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function CountCell({ value, reference }: { value: number | null; reference?: number | null }) {
  const differs =
    value !== null && reference !== null && reference !== undefined && value !== reference;
  return (
    <TableCell className={cn('tabular text-right', differs && 'text-destructive font-medium')}>
      {value ?? '—'}
    </TableCell>
  );
}
