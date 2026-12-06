import { zodResolver } from '@hookform/resolvers/zod';
import { deliveryConfirmSchema, type DeliveryConfirmInput } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  MessageSquareWarningIcon,
  SearchXIcon,
  TruckIcon,
} from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { OrderStatusBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ConfirmationBadge } from './badges';
import { ComplaintCreateDialog } from './complaint-create-dialog';
import { DeliveryCard } from './delivery-card';
import { Facts, PdfButton } from './portal-ui';
import { invalidatePortal, portalKeys } from './queries';
import type { PortalOrderDetailDto } from './types';

type ConfirmValues = DeliveryConfirmInput;

function ConfirmDeliveryDialog({
  order,
  mode,
  onClose,
}: {
  order: PortalOrderDetailDto;
  mode: 'CONFIRMED' | 'DISPUTED' | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<ConfirmValues>({
    resolver: zodResolver(deliveryConfirmSchema),
    defaultValues: { confirmation: 'CONFIRMED', note: '' },
  });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (mode) form.reset({ confirmation: mode, note: '' });
  }, [mode, form]);
  const confirm = useMutation({
    mutationFn: (body: ConfirmValues) =>
      api<PortalOrderDetailDto>(`/portal/orders/${order.id}/confirm-delivery`, {
        method: 'POST',
        body,
      }),
    onSuccess: (o) => {
      qc.setQueryData(portalKeys.order(o.id), o);
      invalidatePortal(qc);
      toast.success(
        o.customerConfirmation === 'DISPUTED'
          ? t('portal.orders.disputed')
          : t('portal.orders.confirmed'),
      );
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  const disputing = mode === 'DISPUTED';
  return (
    <Dialog open={Boolean(mode)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {disputing ? t('portal.orders.disputeTitle') : t('portal.orders.confirmTitle')}
          </DialogTitle>
          <DialogDescription>
            {disputing
              ? t('portal.orders.disputeDescription', { order: order.orderNumber })
              : t('portal.orders.confirmDescription', { order: order.orderNumber })}
          </DialogDescription>
        </DialogHeader>
        <form
          id="confirm-delivery"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => confirm.mutate(v))}
        >
          <Field
            label={disputing ? t('portal.orders.disputeNote') : t('portal.orders.confirmNote')}
            htmlFor="confirm-note"
            error={errors.note?.message}
            required={disputing}
          >
            <Textarea rows={4} {...form.register('note')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="confirm-delivery"
            variant={disputing ? 'destructive' : 'default'}
            loading={confirm.isPending}
          >
            {disputing ? t('portal.orders.dispute') : t('portal.orders.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PortalOrderDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const [confirming, setConfirming] = React.useState<'CONFIRMED' | 'DISPUTED' | null>(null);
  const [complaining, setComplaining] = React.useState(false);
  const query = useQuery({
    queryKey: portalKeys.order(id),
    queryFn: () => api<PortalOrderDetailDto>(`/portal/orders/${id}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });

  if (query.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label={t('common.loading')}>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }
  if (query.isError) {
    return query.error instanceof ApiError && query.error.status === 404 ? (
      <EmptyState
        icon={SearchXIcon}
        title={t('portal.orders.notFound')}
        action={
          <Button variant="outline" asChild>
            <Link to="/portal/orders">
              <ArrowLeftIcon /> {t('portal.orders.back')}
            </Link>
          </Button>
        }
      />
    ) : (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  const o = query.data;
  const delivered = o.deliveries.length > 0;

  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-2 mb-2" asChild>
        <Link to="/portal/orders">
          <ArrowLeftIcon /> {t('portal.orders.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular">{o.orderNumber}</span>
            <OrderStatusBadge status={o.status} />
            {o.isExpress && <Badge variant="warning">{t('portal.common.express')}</Badge>}
            <ConfirmationBadge value={o.customerConfirmation} />
          </span>
        }
        description={o.location?.name}
        actions={
          <div className="flex flex-wrap gap-2">
            {delivered && (
              <PdfButton
                path={`/portal/orders/${o.id}/delivery-note.pdf`}
                fallbackName={`${o.orderNumber}-delivery-note.pdf`}
                label={t('portal.orders.deliveryNote')}
              />
            )}
            {can('portal.create') && (
              <Button variant="outline" size="sm" onClick={() => setComplaining(true)}>
                <MessageSquareWarningIcon /> {t('portal.orders.reportProblem')}
              </Button>
            )}
          </div>
        }
      />

      {o.canConfirm && can('portal.approve') && (
        <Card className="border-primary/40 bg-primary/5 mb-6">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
            <TruckIcon className="text-primary size-5 shrink-0" />
            <div className="flex-1">
              <p className="font-medium">{t('portal.orders.confirmPrompt')}</p>
              <p className="text-muted-foreground text-sm">{t('portal.orders.confirmHint')}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setConfirming('DISPUTED')}>
                <CircleAlertIcon /> {t('portal.orders.dispute')}
              </Button>
              <Button onClick={() => setConfirming('CONFIRMED')}>
                <CheckCircle2Icon /> {t('portal.orders.confirm')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('portal.orders.items')}</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-6">{t('portal.orders.fields.item')}</TableHead>
                      <TableHead className="text-right">
                        {t('portal.orders.fields.expected')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('portal.orders.fields.collected')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('portal.orders.fields.received')}
                      </TableHead>
                      <TableHead className="pr-6 text-right">
                        {t('portal.orders.fields.delivered')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {o.items.map((i) => {
                      const short =
                        i.qtyDelivered !== null &&
                        i.qtyDelivered < (i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected);
                      return (
                        <TableRow key={i.id}>
                          <TableCell className="pl-6">
                            <div className="font-medium">{i.linenCategory}</div>
                            <div className="text-muted-foreground text-xs">
                              {i.service}
                              {i.weightKg && ` · ${i.weightKg} kg`}
                            </div>
                          </TableCell>
                          <TableCell className="tabular text-right">
                            {f.number(i.qtyExpected)}
                          </TableCell>
                          <TableCell className="tabular text-right">
                            {i.qtyCollected === null ? '—' : f.number(i.qtyCollected)}
                          </TableCell>
                          <TableCell className="tabular text-right">
                            {i.qtyReceived === null ? '—' : f.number(i.qtyReceived)}
                          </TableCell>
                          <TableCell
                            className={`tabular pr-6 text-right ${short ? 'text-destructive font-medium' : ''}`}
                          >
                            {i.qtyDelivered === null ? '—' : f.number(i.qtyDelivered)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('portal.orders.deliveries')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              {o.deliveries.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t('portal.orders.notDeliveredYet')}
                </p>
              ) : (
                o.deliveries.map((d) => <DeliveryCard key={d.stopId} delivery={d} />)
              )}
            </CardContent>
          </Card>

          {o.issues.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{t('portal.issues.title')}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {o.issues.map((i) => (
                    <li key={i.id} className="flex items-start gap-3 py-2.5">
                      <CircleAlertIcon className="text-destructive mt-0.5 size-4 shrink-0" />
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-medium">
                          {t('discrepancies.summary', {
                            count: i.quantity,
                            type: t(`discrepancyType.${i.type}`),
                          })}
                          {i.item && <span className="text-muted-foreground"> · {i.item}</span>}
                        </p>
                        {(i.resolution ?? i.note) && (
                          <p className="text-muted-foreground text-xs">{i.resolution ?? i.note}</p>
                        )}
                      </div>
                      <Badge variant={i.status === 'OPEN' ? 'warning' : 'success'}>
                        {t(`discrepancyStatus.${i.status}`)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('portal.orders.summary')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <Facts
                items={[
                  { label: t('portal.orders.fields.pieces'), value: f.number(o.pieces) },
                  {
                    label: t('portal.orders.fields.reference'),
                    value: o.customerReference ?? '—',
                  },
                  {
                    label: t('portal.orders.fields.collection'),
                    value: o.collectionDate ? f.dateTime(o.collectionDate) : '—',
                  },
                  {
                    label: t('portal.orders.fields.due'),
                    value: o.dueAt ? f.dateTime(o.dueAt) : '—',
                  },
                  {
                    label: t('portal.orders.fields.deliveredAt'),
                    value: o.deliveredAt ? f.dateTime(o.deliveredAt) : '—',
                  },
                  {
                    label: t('portal.orders.fields.invoice'),
                    value: o.invoice?.invoiceNumber ? (
                      can('portal_billing.view') ? (
                        <Link to="/portal/invoices" className="text-primary hover:underline">
                          {o.invoice.invoiceNumber}
                        </Link>
                      ) : (
                        o.invoice.invoiceNumber
                      )
                    ) : (
                      '—'
                    ),
                  },
                ]}
              />
              {o.customerConfirmedAt && (
                <p className="text-muted-foreground border-t pt-3 text-xs">
                  {t('portal.orders.confirmedAt', { date: f.dateTime(o.customerConfirmedAt) })}
                  {o.customerConfirmationNote && (
                    <span className="text-foreground mt-1 block text-sm">
                      “{o.customerConfirmationNote}”
                    </span>
                  )}
                </p>
              )}
              {o.notes && <p className="text-muted-foreground border-t pt-3 text-sm">{o.notes}</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('portal.orders.timeline')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="relative grid gap-4 border-l pl-4">
                {o.timeline.map((e, i) => (
                  <li key={`${e.status}-${i}`} className="relative">
                    <span className="bg-primary absolute -left-[21px] top-1.5 size-2.5 rounded-full" />
                    <p className="text-sm font-medium">{t(`orderStatus.${e.status}`)}</p>
                    <p className="text-muted-foreground tabular text-xs">{f.dateTime(e.at)}</p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
      <ConfirmDeliveryDialog order={o} mode={confirming} onClose={() => setConfirming(null)} />
      <ComplaintCreateDialog
        open={complaining}
        orderId={o.id}
        onClose={() => setComplaining(false)}
      />
    </>
  );
}
