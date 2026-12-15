import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellIcon, CheckCheckIcon, CheckIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { notificationKeys, SeverityDot } from '@/components/layout/notification-bell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FilterTabs, FilterTabsList, FilterTabsTrigger } from '@/components/ui/tabs';
import { useNotificationText } from '@/features/notifications/notification-text';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { NotificationDto, Paginated } from '@/lib/types';
import { cn } from '@/lib/utils';

export function NotificationsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const text = useNotificationText();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [filter, setFilter] = React.useState<'all' | 'unread'>('all');
  const [page, setPage] = React.useState(1);
  const query = useQuery({
    queryKey: [...notificationKeys.all, 'page', filter, page],
    queryFn: () =>
      api<Paginated<NotificationDto> & { unreadCount: number }>('/notifications', {
        query: { page, pageSize: 20, unreadOnly: filter === 'unread' },
      }),
    placeholderData: (prev) => prev,
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: notificationKeys.all });
  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }),
    onSettled: invalidate,
  });
  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSettled: invalidate,
  });

  return (
    <>
      <PageHeader
        title={t('notifications.title')}
        description={t('notifications.description')}
        actions={
          <Button
            variant="outline"
            disabled={!query.data?.unreadCount}
            loading={markAll.isPending}
            onClick={() => markAll.mutate()}
          >
            <CheckCheckIcon /> {t('notifications.markAllRead')}
          </Button>
        }
      />
      <FilterTabs
        value={filter}
        onValueChange={(v) => {
          setFilter(v as 'all' | 'unread');
          setPage(1);
        }}
        className="mb-4"
      >
        <FilterTabsList>
          <FilterTabsTrigger value="all">{t('notifications.all')}</FilterTabsTrigger>
          <FilterTabsTrigger value="unread">
            {t('notifications.unread')}{' '}
            {query.data?.unreadCount ? `(${query.data.unreadCount})` : ''}
          </FilterTabsTrigger>
        </FilterTabsList>
      </FilterTabs>
      <Card className="overflow-hidden">
        {query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !query.data ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : !query.data.data.length ? (
          <EmptyState
            icon={BellIcon}
            title={t('notifications.empty')}
            description={t('notifications.emptyHint')}
          />
        ) : (
          <ul className="divide-y">
            {query.data.data.map((n) => (
              <li key={n.id} className={cn('flex gap-3 px-5 py-4', !n.readAt && 'bg-accent/30')}>
                <SeverityDot severity={n.severity} />
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm', !n.readAt && 'font-medium')}>{text(n).title}</p>
                  {n.body && <p className="text-muted-foreground mt-0.5 text-sm">{text(n).body}</p>}
                  <p className="text-muted-foreground mt-1 text-xs" title={f.dateTime(n.createdAt)}>
                    {f.relative(n.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-start gap-1">
                  {n.link && (
                    <Button variant="outline" size="sm" onClick={() => void navigate(n.link!)}>
                      {t('common.open')}
                    </Button>
                  )}
                  {!n.readAt && (
                    <Button variant="ghost" size="sm" onClick={() => markRead.mutate(n.id)}>
                      <CheckIcon /> {t('notifications.markRead')}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {query.data && query.data.meta.totalPages > 1 && (
          <div className="flex items-center justify-end gap-2 border-t px-4 py-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              {t('table.previous')}
            </Button>
            <span className="text-muted-foreground tabular text-sm">
              {page} / {query.data.meta.totalPages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= query.data.meta.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('table.next')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
