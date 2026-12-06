import type { RunDetailDto, RunStopDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  CalendarIcon,
  CarIcon,
  CheckCircle2Icon,
  ClipboardCheckIcon,
  CloudAlertIcon,
  CloudUploadIcon,
  FlagIcon,
  MapPinIcon,
  NavigationIcon,
  PencilIcon,
  PhoneIcon,
  PlayIcon,
  Trash2Icon,
  UserIcon,
  XCircleIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useOnline, useOutbox } from '@/features/offline/hooks';
import { withSavedCopy, useSavedCopyTime } from '@/features/offline/saved-copy';
import { submitFieldAction } from '@/features/offline/sync';
import type { OutboxItem } from '@/features/offline/types';
import { OrderStatusBadge, RunStatusBadge, StopStatusBadge } from '@/features/ops/badges';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { CompleteStopDialog } from './complete-stop-dialog';
import { EditRunDialog } from './edit-run-dialog';
import { applyOutboxToRun } from './offline-run';
import { StopProof } from './stop-proof';
import { mapsUrl, useCanOperateRun, useDayFormatter } from './utils';

export function RunDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { user, tenant } = useSession();
  const online = useOnline();
  const outbox = useOutbox();
  const day = useDayFormatter();
  const f = useFormatters();
  const { confirm, dialog } = useConfirm();
  const [editOpen, setEditOpen] = React.useState(false);
  const [completing, setCompleting] = React.useState<RunStopDto | null>(null);

  const query = useQuery({
    queryKey: opsKeys.run(id),
    queryFn: ({ signal }) =>
      withSavedCopy(user.id, opsKeys.run(id), () => api<RunDetailDto>(`/runs/${id}`, { signal })),
    // Try even when the browser says it is offline, so the saved copy can be shown.
    networkMode: 'offlineFirst',
  });
  const savedCopyAt = useSavedCopyTime(user.id, opsKeys.run(id));
  // The server's copy with this phone's unsent work applied on top.
  const overlay = query.data ? applyOutboxToRun(query.data, outbox.items) : null;
  const run = overlay?.run;
  const canOperate = useCanOperateRun(run);

  const runStep = useMutation({
    networkMode: 'always',
    mutationFn: (step: 'start' | 'finish') =>
      submitFieldAction<RunDetailDto>(
        { userId: user.id, tenantId: tenant.id },
        {
          kind: step === 'start' ? 'run.start' : 'run.finish',
          method: 'POST',
          url: `/runs/${id}/${step}`,
          label: {
            key: step === 'start' ? 'offline.kind.runStart' : 'offline.kind.runFinish',
            params: { run: run?.runNumber ?? '' },
          },
          entity: { type: 'run', id, runId: id },
        },
      ),
    onSuccess: (result, step) => {
      if (result.queued) {
        toast.success(t('offline.savedOnDevice'), { description: t('offline.savedOnDeviceHint') });
        return;
      }
      qc.setQueryData(opsKeys.run(id), result.data);
      invalidateOperations(qc);
      toast.success(
        step === 'start' ? t('logistics.detail.started') : t('logistics.detail.finished'),
      );
    },
    onError: (err) => showApiError(err),
  });

  const action = useMutation({
    mutationFn: ({ path, method = 'POST' }: { path: string; method?: 'POST' | 'DELETE' }) =>
      api<RunDetailDto>(`/runs/${id}${path}`, { method }),
    onSuccess: (updated) => {
      qc.setQueryData(opsKeys.run(id), updated);
      invalidateOperations(qc);
    },
    onError: (err) => showApiError(err),
  });

  if (query.isError) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }
  if (!run) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-16 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    );
  }

  const pending = run.stops.filter((s) => s.status === 'PENDING').length;
  const pct = run.stopCount ? Math.round((run.completedStops / run.stopCount) * 100) : 0;
  const isOpen = run.status === 'PLANNED' || run.status === 'IN_PROGRESS';

  const start = () =>
    confirm({
      title: t('logistics.detail.startTitle', { number: run.runNumber }),
      description: t('logistics.detail.startDescription'),
      confirmLabel: t('logistics.detail.start'),
      onConfirm: () => runStep.mutateAsync('start'),
    });
  const finish = () =>
    confirm({
      title: t('logistics.detail.finishTitle', { number: run.runNumber }),
      description: pending
        ? t('logistics.detail.finishPending', { count: pending })
        : t('logistics.detail.finishDescription'),
      destructive: pending > 0,
      confirmLabel: t('logistics.detail.finish'),
      onConfirm: () => runStep.mutateAsync('finish'),
    });
  const cancel = () =>
    confirm({
      title: t('logistics.detail.cancelTitle', { number: run.runNumber }),
      description: t('logistics.detail.cancelDescription'),
      destructive: true,
      confirmLabel: t('logistics.detail.cancelRun'),
      onConfirm: () =>
        action
          .mutateAsync({ path: '/cancel' })
          .then(() => toast.success(t('logistics.detail.cancelled'))),
    });
  const removeStop = (stop: RunStopDto) =>
    confirm({
      title: t('logistics.detail.removeTitle', { customer: stop.order.customer.name }),
      description: t('logistics.detail.removeDescription', { order: stop.order.orderNumber }),
      destructive: true,
      confirmLabel: t('logistics.detail.remove'),
      onConfirm: () =>
        action
          .mutateAsync({ path: `/stops/${stop.id}`, method: 'DELETE' })
          .then(() => toast.success(t('logistics.detail.removed'))),
    });

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/logistics">
          <ArrowLeftIcon /> {t('logistics.detail.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {run.runNumber} <RunStatusBadge status={run.status} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <CalendarIcon className="size-3.5" /> {day(run.scheduledDate)}
            </span>
            <span className="inline-flex items-center gap-1">
              <UserIcon className="size-3.5" /> {run.driver.name}
            </span>
            <span className="inline-flex items-center gap-1">
              <CarIcon className="size-3.5" />
              {run.vehicle?.registration ?? t('logistics.noVehicle')}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPinIcon className="size-3.5" /> {run.branch.name}
            </span>
          </span>
        }
        actions={
          <>
            {run.status === 'PLANNED' && can('logistics.edit') && (
              <>
                <Button variant="outline" onClick={() => setEditOpen(true)}>
                  <PencilIcon /> {t('logistics.detail.edit')}
                </Button>
                <Button variant="outline" onClick={cancel}>
                  <XCircleIcon /> {t('logistics.detail.cancelRun')}
                </Button>
              </>
            )}
            {run.status === 'PLANNED' && canOperate && (
              <Button size="lg" onClick={start} disabled={run.stops.length === 0}>
                <PlayIcon /> {t('logistics.detail.start')}
              </Button>
            )}
            {run.status === 'IN_PROGRESS' && canOperate && (
              <Button size="lg" variant="outline" onClick={finish}>
                <FlagIcon /> {t('logistics.detail.finish')}
              </Button>
            )}
          </>
        }
      />

      {savedCopyAt && (
        <p
          role="status"
          className="bg-warning/15 dark:text-warning mb-4 rounded-lg px-4 py-3 text-sm text-[oklch(0.45_0.12_65)]"
        >
          {t('offline.savedCopy', { time: f.dateTime(new Date(savedCopyAt)) })}
        </p>
      )}
      {overlay?.runAction && (
        <QueuedNotice item={overlay.runAction} online={online} className="mb-4" />
      )}

      <Card className="mb-4">
        <CardContent className="grid gap-3">
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="font-medium">{t('logistics.fields.progress')}</span>
            <span className="text-muted-foreground tabular">
              {t('logistics.stopsDone', { done: run.completedStops, total: run.stopCount })}
            </span>
          </div>
          <div
            className="bg-muted h-2 overflow-hidden rounded-full"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={run.stopCount}
            aria-valuenow={run.completedStops}
            aria-label={t('logistics.fields.progress')}
          >
            <div
              className="bg-primary h-full rounded-full transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          {run.notes && <p className="text-muted-foreground text-sm">{run.notes}</p>}
          {run.status === 'PLANNED' && canOperate && (
            <p className="text-muted-foreground text-xs">{t('logistics.detail.startHint')}</p>
          )}
        </CardContent>
      </Card>

      <h2 className="mb-2 text-sm font-medium">{t('logistics.detail.stops')}</h2>
      {run.stops.length === 0 ? (
        <Card>
          <CardContent>
            <p className="text-muted-foreground text-sm">{t('logistics.detail.noStops')}</p>
          </CardContent>
        </Card>
      ) : (
        <ol className="grid gap-3">
          {run.stops.map((stop) => (
            <StopCard
              key={stop.id}
              stop={stop}
              queued={overlay?.stops.get(stop.id)}
              online={online}
              canComplete={run.status === 'IN_PROGRESS' && canOperate && stop.status === 'PENDING'}
              canRemove={isOpen && can('logistics.edit') && stop.status === 'PENDING'}
              onComplete={() => setCompleting(stop)}
              onRemove={() => removeStop(stop)}
            />
          ))}
        </ol>
      )}

      {can('logistics.edit') && run.status === 'PLANNED' && (
        <EditRunDialog run={run} open={editOpen} onOpenChange={setEditOpen} />
      )}
      <CompleteStopDialog runId={run.id} stop={completing} onClose={() => setCompleting(null)} />
      {dialog}
    </>
  );
}

/** Banner for a write saved on this phone: waiting to sync, or refused by the server. */
function QueuedNotice({
  item,
  online,
  className,
}: {
  item: OutboxItem;
  online: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const attention = item.status === 'conflict' || item.status === 'failed';
  return (
    <div
      role="status"
      data-testid="queued-notice"
      data-status={item.status}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm',
        attention ? 'bg-destructive/10 text-destructive' : 'bg-info/10 text-info',
        className,
      )}
    >
      {attention ? (
        <CloudAlertIcon className="size-4 shrink-0" />
      ) : (
        <CloudUploadIcon className="size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        {attention
          ? t('offline.notice.attention', { reason: item.lastError?.message ?? '' })
          : online
            ? t('offline.notice.syncing')
            : t('offline.notice.waiting')}
      </span>
      {attention && (
        <Button asChild size="sm" variant="outline">
          <Link to="/sync">{t('offline.notice.review')}</Link>
        </Button>
      )}
    </div>
  );
}

function StopCard({
  stop,
  queued,
  online,
  canComplete,
  canRemove,
  onComplete,
  onRemove,
}: {
  stop: RunStopDto;
  queued?: OutboxItem;
  online: boolean;
  canComplete: boolean;
  canRemove: boolean;
  onComplete: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const loc = stop.order.location;
  const pieces = stop.order.items.reduce((n, i) => n + i.qtyExpected, 0);
  return (
    <li>
      <Card className={cn(stop.status !== 'PENDING' && 'opacity-80')}>
        <CardContent className="grid gap-3">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'tabular flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                stop.status === 'COMPLETED'
                  ? 'bg-success/15 text-success'
                  : stop.status === 'FAILED'
                    ? 'bg-destructive/12 text-destructive'
                    : 'bg-muted',
              )}
              aria-hidden
            >
              {stop.status === 'COMPLETED' ? (
                <CheckCircle2Icon className="size-4" />
              ) : stop.status === 'FAILED' ? (
                <XCircleIcon className="size-4" />
              ) : (
                stop.sequence
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{stop.order.customer.name}</span>
                <Badge variant={stop.type === 'COLLECTION' ? 'info' : 'default'}>
                  {t(`stopType.${stop.type}`)}
                </Badge>
                <StopStatusBadge status={stop.status} />
              </div>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {can('orders.view') ? (
                  <Link
                    to={`/orders/${stop.order.id}`}
                    className="text-primary font-medium hover:underline"
                  >
                    {stop.order.orderNumber}
                  </Link>
                ) : (
                  <span className="font-medium">{stop.order.orderNumber}</span>
                )}{' '}
                · {t('logistics.pieces', { count: pieces })}
              </p>
            </div>
            <OrderStatusBadge status={stop.order.status} />
          </div>

          {loc ? (
            <div className="bg-muted/40 grid gap-1 rounded-lg p-3 text-sm">
              <p className="font-medium">{loc.name}</p>
              <p className="text-muted-foreground">
                {loc.address}
                {loc.city ? `, ${loc.city}` : ''}
              </p>
              {(loc.contactName || loc.phone) && (
                <p className="text-muted-foreground">
                  {loc.contactName}
                  {loc.contactName && loc.phone ? ' · ' : ''}
                  {loc.phone && (
                    <a href={`tel:${loc.phone}`} className="text-primary hover:underline">
                      {loc.phone}
                    </a>
                  )}
                </p>
              )}
              {loc.deliveryNotes && <p className="text-xs italic">{loc.deliveryNotes}</p>}
              <div className="mt-1 flex flex-wrap gap-2">
                {loc.phone && (
                  <Button asChild variant="outline" size="sm">
                    <a href={`tel:${loc.phone}`}>
                      <PhoneIcon /> {t('logistics.detail.call')}
                    </a>
                  </Button>
                )}
                <Button asChild variant="outline" size="sm">
                  <a
                    href={mapsUrl(loc.address, loc.city)}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <NavigationIcon /> {t('logistics.detail.directions')}
                  </a>
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">{t('logistics.detail.noLocation')}</p>
          )}

          {stop.status !== 'PENDING' && (
            <dl className="grid gap-1 text-sm sm:grid-cols-2">
              {stop.recipientName && (
                <div>
                  <dt className="text-muted-foreground text-xs">
                    {t('logistics.fields.recipient')}
                  </dt>
                  <dd>{stop.recipientName}</dd>
                </div>
              )}
              {stop.failureReason && (
                <div>
                  <dt className="text-muted-foreground text-xs">
                    {t('logistics.fields.failureReason')}
                  </dt>
                  <dd>{stop.failureReason}</dd>
                </div>
              )}
              {stop.completedAt && (
                <div>
                  <dt className="text-muted-foreground text-xs">
                    {t('logistics.fields.completedAt')}
                  </dt>
                  <dd className="tabular">{f.dateTime(stop.completedAt)}</dd>
                </div>
              )}
              {stop.notes && (
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground text-xs">{t('logistics.fields.notes')}</dt>
                  <dd>{stop.notes}</dd>
                </div>
              )}
            </dl>
          )}

          {queued && <QueuedNotice item={queued} online={online} />}
          {stop.status !== 'PENDING' && !queued && <StopProof stop={stop} />}

          {(canComplete || canRemove) && (
            <div className="flex flex-wrap gap-2">
              {canComplete && (
                <Button size="lg" className="flex-1 sm:flex-none" onClick={onComplete}>
                  <ClipboardCheckIcon /> {t('logistics.detail.completeStop')}
                </Button>
              )}
              {canRemove && (
                <Button variant="ghost" onClick={onRemove}>
                  <Trash2Icon /> {t('logistics.detail.remove')}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </li>
  );
}
