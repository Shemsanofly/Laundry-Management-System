import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellIcon, CheckCheckIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { useNotificationText } from '@/features/notifications/notification-text';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { NotificationDto, Paginated } from '@/lib/types';
import { cn } from '@/lib/utils';

type NotificationPage = Paginated<NotificationDto> & { unreadCount: number };

export const notificationKeys = {
  all: ['notifications'] as const,
  recent: ['notifications', 'recent'] as const,
};

export function SeverityDot({ severity }: { severity: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-1.5 size-2 shrink-0 rounded-full',
        severity === 'critical'
          ? 'bg-destructive'
          : severity === 'warning'
            ? 'bg-warning'
            : severity === 'success'
              ? 'bg-success'
              : 'bg-info',
      )}
    />
  );
}

/** `allHref`: the full notifications page (the portal has its own). */
export function NotificationBell({ allHref = '/notifications' }: { allHref?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);
  const text = useNotificationText();
  const { data, isLoading } = useQuery({
    queryKey: notificationKeys.recent,
    queryFn: () => api<NotificationPage>('/notifications', { query: { pageSize: 8 } }),
    refetchInterval: 120_000, // fallback when the realtime connection is unavailable
  });
  const unread = data?.unreadCount ?? 0;

  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <span className="sr-only">{t('notifications.open', { count: unread })}</span>
          <BellIcon className="size-[18px]" aria-hidden />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="bg-destructive text-destructive-foreground tabular absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(380px,calc(100vw-1.5rem))] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold">{t('notifications.title')}</p>
          <Button
            variant="ghost"
            size="sm"
            disabled={!unread || markAll.isPending}
            onClick={() => markAll.mutate()}
          >
            <CheckCheckIcon /> {t('notifications.markAllRead')}
          </Button>
        </div>
        <div className="max-h-[400px] overflow-y-auto">
          {isLoading ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : !data?.data.length ? (
            <p className="text-muted-foreground px-4 py-10 text-center text-sm">
              {t('notifications.empty')}
            </p>
          ) : (
            <ul>
              {data.data.map((n) => {
                const { title, body } = text(n);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      className={cn(
                        'hover:bg-muted/60 flex w-full gap-3 border-b px-4 py-3 text-left transition last:border-0',
                        !n.readAt && 'bg-accent/40',
                      )}
                      onClick={() => {
                        if (!n.readAt) markRead.mutate(n.id);
                        if (n.link) {
                          setOpen(false);
                          void navigate(n.link);
                        }
                      }}
                    >
                      <SeverityDot severity={n.severity} />
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-sm', !n.readAt && 'font-medium')}>
                          {title}
                        </span>
                        {body && (
                          <span className="text-muted-foreground mt-0.5 line-clamp-2 block text-xs">
                            {body}
                          </span>
                        )}
                        <span className="text-muted-foreground mt-1 block text-[11px]">
                          {f.relative(n.createdAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="border-t p-2">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => setOpen(false)}
          >
            <Link to={allHref}>{t('notifications.viewAll')}</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
