import type { PermissionKey } from '@linenflow/shared';
import {
  CloudCheckIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Trash2Icon,
  WifiOffIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { useOnline, useOutbox, useSyncState } from './hooks';
import { removeOutboxItem, requeueOutboxItem } from './outbox';
import { syncEngine } from './sync';
import type { OutboxItem } from './types';

const STATUS_VARIANT = {
  pending: 'info',
  syncing: 'info',
  conflict: 'destructive',
  failed: 'warning',
} as const;

function entityLink(item: OutboxItem, can: (p: PermissionKey) => boolean): string | null {
  if (item.entity.runId) return `/logistics/runs/${item.entity.runId}`;
  if (item.entity.type === 'order' && can('orders.view')) return `/orders/${item.entity.id}`;
  if (item.entity.type === 'batch' && can('production.view'))
    return `/production/batches/${item.entity.id}`;
  return null;
}

/** Sync center: what is saved on this device and not yet on the server, and why. */
export function SyncPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const online = useOnline();
  const outbox = useOutbox();
  const sync = useSyncState();
  const { confirm, dialog } = useConfirm();

  const syncNow = () => {
    if (!online) {
      toast.info(t('offline.page.stillOffline'));
      return;
    }
    void syncEngine.drain(true);
  };

  const retry = (item: OutboxItem) =>
    void requeueOutboxItem(item.id).then(() => {
      if (online) void syncEngine.drain(true);
    });

  const discard = (item: OutboxItem) =>
    confirm({
      title: t('offline.page.discardTitle'),
      description: t('offline.page.discardDescription', {
        item: t(item.label.key, item.label.params),
      }),
      confirmLabel: t('offline.page.discard'),
      destructive: true,
      onConfirm: () =>
        removeOutboxItem(item.id).then(() => toast.success(t('offline.page.discarded'))),
    });

  let status: string;
  if (!online) status = t('offline.page.statusOffline');
  else if (sync.paused === 'auth') status = t('offline.page.statusSignIn');
  else if (sync.running) status = t('offline.page.statusSyncing');
  else if (outbox.waiting) status = t('offline.page.statusWaiting');
  else status = t('offline.page.statusSynced');

  return (
    <>
      <PageHeader
        title={t('offline.page.title')}
        description={t('offline.page.description')}
        actions={
          <Button
            size="lg"
            onClick={syncNow}
            disabled={!outbox.waiting || sync.running}
            loading={sync.running}
          >
            <RefreshCwIcon /> {t('offline.page.syncNow')}
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span className="inline-flex items-center gap-2 font-medium" role="status">
            {online ? (
              <CloudCheckIcon className="text-success size-4" />
            ) : (
              <WifiOffIcon className="text-warning size-4" />
            )}
            {status}
          </span>
          <span className="text-muted-foreground">
            {t('offline.page.counts', { waiting: outbox.waiting, attention: outbox.attention })}
          </span>
          {sync.lastSyncAt && (
            <span className="text-muted-foreground">
              {t('offline.page.lastSync', { time: f.dateTime(new Date(sync.lastSyncAt)) })}
            </span>
          )}
        </CardContent>
      </Card>

      {outbox.otherAccounts > 0 && (
        <p className="bg-muted mb-4 rounded-lg px-4 py-3 text-sm">
          {t('offline.page.otherAccounts', { count: outbox.otherAccounts })}
        </p>
      )}

      {!outbox.loaded ? (
        <div className="grid gap-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : outbox.items.length === 0 ? (
        <Card>
          <EmptyState
            icon={CloudCheckIcon}
            title={t('offline.page.empty')}
            description={t('offline.page.emptyDescription')}
          />
        </Card>
      ) : (
        <ol className="grid gap-3" aria-label={t('offline.page.listLabel')}>
          {outbox.items.map((item) => {
            const link = entityLink(item, can);
            const needsAction = item.status === 'conflict' || item.status === 'failed';
            return (
              <li key={item.id}>
                <Card data-testid="outbox-item" data-status={item.status}>
                  <CardContent className="grid gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">{t(item.label.key, item.label.params)}</p>
                        <p className="text-muted-foreground text-xs">
                          {t('offline.page.savedAt', { time: f.dateTime(item.createdAt) })}
                          {item.attempts > 0 &&
                            ` · ${t('offline.page.attempts', { count: item.attempts })}`}
                        </p>
                      </div>
                      <Badge variant={STATUS_VARIANT[item.status]}>
                        {t(`offline.status.${item.status}`)}
                      </Badge>
                    </div>
                    {item.lastError && (
                      <p
                        className={
                          needsAction
                            ? 'bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm'
                            : 'text-muted-foreground text-xs'
                        }
                      >
                        {needsAction
                          ? item.lastError.message
                          : t('offline.page.willRetry', { reason: item.lastError.message })}
                      </p>
                    )}
                    {needsAction && (
                      <p className="text-muted-foreground text-xs">
                        {item.status === 'conflict'
                          ? t('offline.page.conflictHint')
                          : t('offline.page.failedHint')}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {needsAction && (
                        <Button size="lg" variant="outline" onClick={() => retry(item)}>
                          <RotateCcwIcon /> {t('offline.page.retry')}
                        </Button>
                      )}
                      {link && (
                        <Button asChild size="lg" variant="ghost">
                          <Link to={link}>
                            <ExternalLinkIcon /> {t('offline.page.open')}
                          </Link>
                        </Button>
                      )}
                      <Button
                        size="lg"
                        variant="ghost"
                        className="text-destructive"
                        disabled={item.status === 'syncing'}
                        onClick={() => discard(item)}
                      >
                        <Trash2Icon /> {t('offline.page.discard')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ol>
      )}
      {dialog}
    </>
  );
}
