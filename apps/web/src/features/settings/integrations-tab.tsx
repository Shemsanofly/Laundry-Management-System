import type { IntegrationStatusDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import {
  CheckIcon,
  MailIcon,
  MessageCircleIcon,
  MessageSquareIcon,
  PlugIcon,
  SmartphoneIcon,
  XIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { messagingKeys } from './messaging-settings';

const ICONS: Record<string, typeof MailIcon> = {
  email: MailIcon,
  sms: MessageSquareIcon,
  whatsapp: MessageCircleIcon,
  payments: SmartphoneIcon,
};

const CHECKS = ['configured', 'includedInPlan', 'platformFlagOn', 'enabledForWorkspace'] as const;

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className={cn('flex items-center gap-1.5', !ok && 'text-muted-foreground')}>
      {ok ? <CheckIcon className="text-success size-3.5" /> : <XIcon className="size-3.5" />}
      {label}
    </li>
  );
}

/** Settings → Integrations: every external integration of the platform, rendered generically. */
export function IntegrationsTab() {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: messagingKeys.integrations,
    queryFn: () => api<{ data: IntegrationStatusDto[] }>('/tenant/integrations'),
  });
  if (query.isPending) return <Skeleton className="h-72 max-w-3xl rounded-xl" />;
  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        className="bg-card max-w-3xl rounded-xl border"
      />
    );
  const items = query.data.data;

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>{t('integrations.title')}</CardTitle>
        <CardDescription>{t('integrations.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <EmptyState icon={PlugIcon} title={t('integrations.empty')} />
        ) : (
          <ul className="divide-y">
            {items.map((i) => {
              const Icon = ICONS[i.key] ?? ICONS[i.category] ?? PlugIcon;
              return (
                <li key={i.key} className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
                  <Icon className="text-muted-foreground mt-0.5 size-5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">
                        {t(`integrations.names.${i.key}`, { defaultValue: i.key })}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {t(`integrations.categories.${i.category}`, { defaultValue: i.category })}
                        {i.provider &&
                          ` · ${t(`integrations.providers.${i.provider}`, { defaultValue: i.provider })}`}
                      </span>
                    </div>
                    <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                      {CHECKS.map((k) => (
                        <Check key={k} ok={i[k]} label={t(`integrations.checks.${k}`)} />
                      ))}
                    </ul>
                  </div>
                  {i.active ? (
                    <Badge variant="success">{t('integrations.active')}</Badge>
                  ) : (
                    <Badge variant="secondary">{t('integrations.inactive')}</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-muted-foreground mt-4 text-xs">{t('integrations.note')}</p>
      </CardContent>
    </Card>
  );
}
