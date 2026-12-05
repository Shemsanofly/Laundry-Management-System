import { useQuery } from '@tanstack/react-query';
import { CheckIcon, MailIcon, MessageCircleIcon, MessageSquareIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { SubscriptionInfo } from '@/lib/types';
import { cn } from '@/lib/utils';

const CHANNEL_ICONS: Record<string, typeof MailIcon> = {
  email: MailIcon,
  sms: MessageSquareIcon,
  whatsapp: MessageCircleIcon,
};

function Meter({ label, used, max }: { label: string; used: number; max: number }) {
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

export function PlanUsage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const sub = useQuery({
    queryKey: ['tenant', 'subscription'],
    queryFn: () => api<SubscriptionInfo>('/tenant/subscription'),
  });
  if (sub.isPending) return <Skeleton className="h-72 max-w-3xl rounded-xl" />;
  if (sub.isError)
    return (
      <ErrorState
        error={sub.error}
        onRetry={() => void sub.refetch()}
        className="bg-card max-w-3xl rounded-xl border"
      />
    );
  const s = sub.data;

  return (
    <div className="grid max-w-3xl gap-5">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle>{s.plan ? s.plan.name : t('settings.plan.none')}</CardTitle>
              <CardDescription>
                {s.plan &&
                  t('settings.plan.price', {
                    price: f.money(s.plan.monthlyPrice, s.plan.currency),
                  })}
              </CardDescription>
            </div>
            {s.status && (
              <Badge
                variant={
                  s.status === 'ACTIVE' ? 'success' : s.status === 'TRIALING' ? 'info' : 'warning'
                }
              >
                {t(`settings.plan.status.${s.status}`, { defaultValue: s.status })}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid gap-5">
          {s.trialEndsAt && s.status === 'TRIALING' && (
            <p className="text-muted-foreground text-sm">
              {t('settings.plan.trialEnds', { date: f.date(s.trialEndsAt) })}
            </p>
          )}
          {s.plan && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Meter label={t('settings.plan.users')} used={s.usage.users} max={s.plan.maxUsers} />
              <Meter
                label={t('settings.plan.branches')}
                used={s.usage.branches}
                max={s.plan.maxBranches}
              />
            </div>
          )}
          {s.plan && (
            <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
              {Object.entries(s.plan.features).map(([k, on]) => (
                <li
                  key={k}
                  className={cn('flex items-center gap-2', !on && 'text-muted-foreground')}
                >
                  {on ? (
                    <CheckIcon className="text-success size-4" />
                  ) : (
                    <XIcon className="size-4" />
                  )}
                  {t(`settings.plan.features.${k}`, { defaultValue: k })}
                </li>
              ))}
            </ul>
          )}
          <p className="text-muted-foreground text-xs">{t('settings.plan.billingNote')}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.channels.title')}</CardTitle>
          <CardDescription>{t('settings.channels.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {s.channels.map((c) => {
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
    </div>
  );
}
