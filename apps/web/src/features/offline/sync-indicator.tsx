import { CloudAlertIcon, CloudCheckIcon, CloudUploadIcon, WifiOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useOnline, useOutbox, useSyncState } from './hooks';

/** Header status of the outbox: offline, writes waiting, writes needing attention, or synced. */
export function SyncIndicator() {
  const { t } = useTranslation();
  const online = useOnline();
  const outbox = useOutbox();
  const sync = useSyncState();

  let Icon = CloudCheckIcon;
  let label = t('offline.indicator.synced');
  let tone = 'text-muted-foreground';
  let showText = false;
  if (outbox.attention) {
    Icon = CloudAlertIcon;
    label = t('offline.indicator.attention', { count: outbox.attention });
    tone = 'bg-destructive/12 text-destructive';
    showText = true;
  } else if (!online) {
    Icon = WifiOffIcon;
    label = outbox.waiting
      ? t('offline.indicator.offlineWaiting', { count: outbox.waiting })
      : t('offline.indicator.offline');
    tone = 'bg-warning/15 dark:text-warning text-[oklch(0.5_0.12_65)]';
    showText = true;
  } else if (outbox.waiting) {
    Icon = CloudUploadIcon;
    label =
      sync.paused === 'auth'
        ? t('offline.indicator.signIn', { count: outbox.waiting })
        : t('offline.indicator.waiting', { count: outbox.waiting });
    tone = 'bg-info/12 text-info';
    showText = true;
  }

  return (
    <Button
      asChild
      variant="ghost"
      size={showText ? 'sm' : 'icon'}
      className={cn('shrink-0', tone)}
      aria-label={label}
      title={label}
    >
      <Link to="/sync" data-testid="sync-indicator" data-state={showText ? 'busy' : 'synced'}>
        <Icon className={cn(sync.running && outbox.waiting > 0 && 'animate-pulse')} />
        {showText && <span className="hidden max-w-48 truncate sm:inline">{label}</span>}
      </Link>
    </Button>
  );
}
