import { useQuery } from '@tanstack/react-query';
import { TruckIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { DeliveryCard } from './delivery-card';
import { PdfButton } from './portal-ui';
import { portalKeys } from './queries';
import type { PortalDeliveryDto } from './types';

export function PortalDeliveriesPage() {
  const { t } = useTranslation();
  const [page, setPage] = React.useState(1);
  const query = useQuery({
    queryKey: [...portalKeys.deliveries, { page }],
    queryFn: ({ signal }) =>
      api<Paginated<PortalDeliveryDto>>('/portal/deliveries', {
        signal,
        query: { page, pageSize: 20 },
      }),
    placeholderData: (prev) => prev,
  });
  const meta = query.data?.meta;

  return (
    <>
      <PageHeader
        title={t('portal.deliveries.title')}
        description={t('portal.deliveries.description')}
      />
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : !query.data ? (
        <div className="grid gap-3" role="status" aria-label={t('common.loading')}>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-lg" />
          ))}
        </div>
      ) : query.data.data.length === 0 ? (
        <EmptyState
          icon={TruckIcon}
          title={t('portal.deliveries.empty')}
          description={t('portal.deliveries.emptyDescription')}
          className="bg-card rounded-xl border"
        />
      ) : (
        <div className="grid gap-3">
          {query.data.data.map((d) => (
            <div key={d.stopId} className="bg-card grid gap-2 rounded-lg">
              <DeliveryCard delivery={d} showOrder />
              <div className="flex justify-end px-3 pb-2">
                <PdfButton
                  path={`/portal/orders/${d.order.id}/delivery-note.pdf`}
                  fallbackName={`${d.order.orderNumber}-delivery-note.pdf`}
                  label={t('portal.orders.deliveryNote')}
                  variant="ghost"
                />
              </div>
            </div>
          ))}
          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-sm">
              <span className="text-muted-foreground">
                {t('table.range', {
                  from: (meta.page - 1) * meta.pageSize + 1,
                  to: Math.min(meta.page * meta.pageSize, meta.total),
                  total: meta.total,
                })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {t('table.previous')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={meta.page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('table.next')}
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
