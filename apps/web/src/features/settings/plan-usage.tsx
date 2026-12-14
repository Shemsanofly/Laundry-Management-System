import { useQuery } from '@tanstack/react-query';
import { MailIcon, MessageCircleIcon, MessageSquareIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import type { SubscriptionInfo } from '@/lib/types';
import { cn } from '@/lib/utils';

const CHANNEL_ICONS: Record<string, typeof MailIcon> = {
  email: MailIcon,
  sms: MessageSquareIcon,
  whatsapp: MessageCircleIcon,
};

/** Usage against a limit, coloured as it fills up. */
export function UsageMeter({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular text-muted-foreground">
          {used} / {max}
        </span>
      </div>
      <div
        className="bg-muted h-2 overflow-hidden rounded-full"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={used}
      >
        <div
          className={cn(
            'h-full rounded-full transition-all',
            pct >= 90 ? 'bg-destructive' : pct >= 75 ? 'bg-warning' : 'bg-primary',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/** Notification channels and whether each is configured (from GET /tenant/subscription). */
export function NotificationChannelsCard() {
  const { t } = useTranslation();
  const sub = useQuery({
    queryKey: ['tenant', 'subscription'],
    queryFn: () => api<SubscriptionInfo>('/tenant/subscription'),
  });
  if (sub.isPending) return <Skeleton className="h-48 rounded-xl" />;
  if (sub.isError)
    return (
      <ErrorState
        error={sub.error}
        onRetry={() => void sub.refetch()}
        className="bg-card rounded-xl border"
      />
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settings.channels.title')}</CardTitle>
        <CardDescription>{t('settings.channels.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {sub.data.channels.map((c) => {
            const Icon = CHANNEL_ICONS[c.name] ?? MailIcon;
            return (
              <li key={c.name} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Icon className="text-muted-foreground size-4" />
                <div className="flex-1">
                  <div className="text-sm font-medium">
                    {t(`settings.channels.names.${c.name}`, { defaultValue: c.name })}
                  </div>
                  {!c.enabled && (
                    <div className="text-muted-foreground text-xs">
                      {t(`settings.channels.reasons.${c.name}`, {
                        defaultValue: c.disabledReason ?? '',
                      })}
                    </div>
                  )}
                </div>
                {c.enabled ? (
                  <Badge variant="success">{t('settings.channels.enabled')}</Badge>
                ) : (
                  <Badge variant="secondary">{t('settings.channels.disabled')}</Badge>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
