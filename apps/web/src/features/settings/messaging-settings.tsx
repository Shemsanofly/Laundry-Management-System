import {
  CUSTOMER_MESSAGE_EVENTS,
  type CustomerMessageEvent,
  type MessagingChannelDto,
  type MessagingSettingsDto,
  type MessagingSettingsUpdate,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MessageCircleIcon,
  MessageSquareIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

export const messagingKeys = {
  settings: ['messaging', 'settings'] as const,
  messages: ['messaging', 'messages'] as const,
  integrations: ['tenant', 'integrations'] as const,
};

const CHANNEL_ICONS = { SMS: MessageSquareIcon, WHATSAPP: MessageCircleIcon } as const;

function ChannelRow({
  channel,
  editable,
  pending,
  onToggle,
}: {
  channel: MessagingChannelDto;
  editable: boolean;
  pending: boolean;
  onToggle: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const Icon = CHANNEL_ICONS[channel.channel];
  const id = `messaging-${channel.channel}`;
  // A channel that cannot send can still be switched off, never on.
  const canSwitch = editable && (channel.enabled || !channel.unavailableReason);
  return (
    <li className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
      <Icon className="text-muted-foreground mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="text-sm font-medium">
            {t(`messaging.channels.${channel.channel}`)}
          </label>
          {channel.active ? (
            <Badge variant="success">{t('messaging.state.active')}</Badge>
          ) : channel.unavailableReason ? (
            <Badge variant="warning">{t('messaging.state.unavailable')}</Badge>
          ) : (
            <Badge variant="secondary">{t('messaging.state.off')}</Badge>
          )}
        </div>
        <p id={`${id}-hint`} className="text-muted-foreground mt-0.5 text-xs">
          {channel.unavailableReason
            ? t(`messaging.reasons.${channel.unavailableReason}`)
            : t(`messaging.channelHints.${channel.channel}`)}
        </p>
        {channel.unavailableReason === 'NOT_IN_PLAN' && channel.plansWithFeature.length > 0 && (
          <p className="text-muted-foreground mt-1 text-xs">
            {t('messaging.includedIn', {
              plans: channel.plansWithFeature.map((p) => p.name).join(', '),
            })}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={channel.enabled}
        disabled={!canSwitch || pending}
        onCheckedChange={onToggle}
        aria-describedby={`${id}-hint`}
      />
    </li>
  );
}

/** Settings → Messaging: SMS and WhatsApp channels, events, consent and the message log. */
export function MessagingSettings() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const editable = can('settings.edit');
  const query = useQuery({
    queryKey: messagingKeys.settings,
    queryFn: () => api<MessagingSettingsDto>('/messaging/settings'),
  });
  const save = useMutation({
    mutationFn: (body: MessagingSettingsUpdate) =>
      api<MessagingSettingsDto>('/messaging/settings', { method: 'PATCH', body }),
    onSuccess: (data) => {
      qc.setQueryData(messagingKeys.settings, data);
      void qc.invalidateQueries({ queryKey: messagingKeys.integrations });
      toast.success(t('messaging.saved'));
    },
    onError: (err) => showApiError(err),
  });

  if (query.isPending) return <Skeleton className="h-96 max-w-3xl rounded-xl" />;
  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        className="bg-card max-w-3xl rounded-xl border"
      />
    );
  const s = query.data;

  // Neither channel is in the plan: say which plans include them instead of showing controls.
  if (s.channels.every((c) => !c.includedInPlan)) {
    const plans = [
      ...new Map(s.channels.flatMap((c) => c.plansWithFeature).map((p) => [p.code, p])).values(),
    ];
    return (
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SparklesIcon className="text-primary size-4" /> {t('messaging.notInPlan.title')}
          </CardTitle>
          <CardDescription>{t('messaging.notInPlan.description')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {plans.length > 0 ? (
            <p>
              {t('messaging.includedIn', { plans: plans.map((p) => p.name).join(', ') })}
            </p>
          ) : (
            <p className="text-muted-foreground">{t('messaging.notInPlan.noPlans')}</p>
          )}
          <div>
            <Button asChild variant="outline" size="sm">
              <Link to="/settings?tab=billing">{t('messaging.notInPlan.viewBilling')}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const anyEnabled = s.channels.some((c) => c.enabled);
  const toggleEvent = (event: CustomerMessageEvent, on: boolean) => {
    const next = on ? [...s.events, event] : s.events.filter((e) => e !== event);
    save.mutate({ events: CUSTOMER_MESSAGE_EVENTS.filter((e) => next.includes(e)) });
  };

  return (
    <div className="grid max-w-3xl gap-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>{t('messaging.title')}</CardTitle>
              <CardDescription>{t('messaging.description')}</CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link to="/settings/messages">
                <ScrollTextIcon /> {t('messaging.viewLog')}
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {s.channels.map((c) => (
              <ChannelRow
                key={c.channel}
                channel={c}
                editable={editable}
                pending={save.isPending}
                onToggle={(on) =>
                  save.mutate(c.channel === 'SMS' ? { smsEnabled: on } : { whatsappEnabled: on })
                }
              />
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('messaging.events.title')}</CardTitle>
          <CardDescription>
            {anyEnabled ? t('messaging.events.description') : t('messaging.events.whenOn')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-3 sm:grid-cols-2">
            {CUSTOMER_MESSAGE_EVENTS.map((event) => {
              const id = `event-${event}`;
              return (
                <li key={event} className="flex items-start gap-2.5">
                  <Checkbox
                    id={id}
                    className="mt-0.5"
                    checked={s.events.includes(event)}
                    disabled={!editable || save.isPending}
                    onCheckedChange={(v) => toggleEvent(event, v === true)}
                  />
                  <label htmlFor={id} className="grid gap-0.5 text-sm">
                    <span className="font-medium">{t(`messaging.eventNames.${event}`)}</span>
                    <span className="text-muted-foreground text-xs">
                      {t(`messaging.eventHints.${event}`)}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheckIcon className="text-muted-foreground size-4" />
            {t('messaging.consent.title')}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-muted-foreground grid gap-2 text-sm">
          <p>{t('messaging.consent.body')}</p>
          <p>{t('messaging.consent.language')}</p>
          <p>{t('messaging.consent.retention')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
