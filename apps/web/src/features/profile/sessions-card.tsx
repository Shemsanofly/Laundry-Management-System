import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LaptopIcon, SmartphoneIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { SessionDto } from '@/lib/types';

/**
 * A short, human description of a user agent string (no fingerprinting library needed).
 * `label` is null when the device cannot be told; product names are not translated.
 */
export function describeUserAgent(ua: string | null): { label: string | null; mobile: boolean } {
  if (!ua) return { label: null, mobile: false };
  const mobile = /Mobi|Android|iPhone|iPad/i.test(ua);
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iOS/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  if (!browser) return { label: os || null, mobile };
  return { label: os ? `${browser} · ${os}` : browser, mobile };
}

export function SessionsCard() {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const sessions = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => api<{ data: SessionDto[] }>('/auth/sessions').then((r) => r.data),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast.success(t('profile.sessions.revoked')),
    onError: (err) => showApiError(err),
    onSettled: () => qc.invalidateQueries({ queryKey: ['auth', 'sessions'] }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.sessions.title')}</CardTitle>
        <CardDescription>{t('profile.sessions.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {sessions.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : sessions.isError ? (
          <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
        ) : (
          <ul className="divide-y">
            {sessions.data.map((s) => {
              const d = describeUserAgent(s.userAgent);
              const Icon = d.mobile ? SmartphoneIcon : LaptopIcon;
              return (
                <li key={s.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <Icon className="text-muted-foreground size-5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {d.label ?? t('profile.sessions.unknownDevice')}
                      {s.current && (
                        <Badge variant="success">{t('profile.sessions.current')}</Badge>
                      )}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {s.ip ?? '—'} ·{' '}
                      {t('profile.sessions.lastActive', { when: f.relative(s.lastUsedAt) })} ·{' '}
                      {t('profile.sessions.signedIn', { when: f.date(s.createdAt) })}
                    </div>
                  </div>
                  {!s.current && (
                    <Button
                      variant="outline"
                      size="sm"
                      loading={revoke.isPending && revoke.variables === s.id}
                      onClick={() => revoke.mutate(s.id)}
                    >
                      {t('profile.sessions.revoke')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
