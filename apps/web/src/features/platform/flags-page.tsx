import type { PlatformFlag, PlatformFlagDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import { PageSkeleton, showPlatformError } from './platform-ui';

export function FlagsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = usePlatformAuth();
  const manage = can('flags.manage');
  const { confirm, dialog } = useConfirm();
  const query = useQuery({
    queryKey: ['platform', 'flags'],
    queryFn: ({ signal }) => platformApi<{ data: PlatformFlagDto[] }>('/flags', { signal }),
    select: (r) => r.data,
  });
  const update = useMutation({
    mutationFn: ({ key, enabled }: { key: PlatformFlag; enabled: boolean }) =>
      platformApi<PlatformFlagDto>(`/flags/${key}`, { method: 'PUT', body: { enabled } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'flags'] });
      toast.success(t('platform.flags.saved'));
    },
    onError: (err) => showPlatformError(err),
  });

  return (
    <>
      <PageHeader title={t('platform.flags.title')} description={t('platform.flags.description')} />
      {query.isPending ? (
        <PageSkeleton />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <Card className="divide-y">
          {query.data.map((flag) => (
            <div key={flag.key} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {t(`platform.flags.keys.${flag.key}.name`)}
                  {!flag.overridden && (
                    <Badge variant="outline">{t('platform.flags.default')}</Badge>
                  )}
                </div>
                <p className="text-muted-foreground text-xs">
                  {t(`platform.flags.keys.${flag.key}.description`)}
                </p>
                {flag.updatedAt && (
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {t('platform.flags.changedBy', {
                      name: flag.updatedBy?.name ?? t('platform.unknown'),
                      time: f.dateTime(flag.updatedAt),
                    })}
                  </p>
                )}
              </div>
              <Switch
                checked={flag.enabled}
                disabled={!manage || update.isPending}
                aria-label={t(`platform.flags.keys.${flag.key}.name`)}
                onCheckedChange={(enabled) =>
                  confirm({
                    title: t(
                      enabled ? 'platform.flags.enableTitle' : 'platform.flags.disableTitle',
                      {
                        name: t(`platform.flags.keys.${flag.key}.name`),
                      },
                    ),
                    description: t('platform.flags.confirmDescription'),
                    confirmLabel: t(enabled ? 'platform.flags.enable' : 'platform.flags.disable'),
                    destructive: !enabled,
                    onConfirm: () => update.mutateAsync({ key: flag.key, enabled }),
                  })
                }
              />
            </div>
          ))}
        </Card>
      )}
      {!manage && (
        <p className="text-muted-foreground mt-3 text-xs">{t('platform.flags.readOnly')}</p>
      )}
      {dialog}
    </>
  );
}
