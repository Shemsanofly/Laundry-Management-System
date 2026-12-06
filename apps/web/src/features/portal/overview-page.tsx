import { useQuery } from '@tanstack/react-query';
import {
  CalendarClockIcon,
  ClipboardListIcon,
  MessageSquareWarningIcon,
  PackageCheckIcon,
  PlusIcon,
  SignatureIcon,
  TriangleAlertIcon,
  TruckIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/features/auth/auth-context';
import { OrderStatusBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { ComplaintCreateDialog } from './complaint-create-dialog';
import { CardsSkeleton, StatCard } from './portal-ui';
import { portalKeys } from './queries';
import { RequestCreateDialog } from './request-create-dialog';
import type { PortalOverviewDto } from './types';

export function PortalOverviewPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { session, can } = useAuth();
  const [requesting, setRequesting] = React.useState(false);
  const [complaining, setComplaining] = React.useState(false);
  const overview = useQuery({
    queryKey: portalKeys.overview,
    queryFn: () => api<PortalOverviewDto>('/portal/overview'),
  });
  const o = overview.data;

  return (
    <>
      <PageHeader
        title={t('portal.overview.title', { name: session?.user.name.split(' ')[0] ?? '' })}
        description={t('portal.overview.description')}
        actions={
          can('portal.create') && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setComplaining(true)}>
                <MessageSquareWarningIcon /> {t('portal.complaints.new')}
              </Button>
              <Button onClick={() => setRequesting(true)}>
                <PlusIcon /> {t('portal.requests.new')}
              </Button>
            </div>
          )
        }
      />
      {overview.isError ? (
        <ErrorState
          error={overview.error}
          onRetry={() => void overview.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : !o ? (
        <CardsSkeleton count={6} />
      ) : (
        <div className="grid gap-6">
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              label={t('portal.overview.activeOrders')}
              value={f.number(o.activeOrders)}
              icon={ClipboardListIcon}
              to="/portal/orders"
            />
            <StatCard
              label={t('portal.overview.readyForDelivery')}
              value={f.number(o.readyForDelivery)}
              icon={TruckIcon}
              to="/portal/orders"
              tone={o.readyForDelivery ? 'success' : undefined}
            />
            <StatCard
              label={t('portal.overview.awaitingConfirmation')}
              value={f.number(o.awaitingConfirmation)}
              icon={SignatureIcon}
              to="/portal/orders?view=history"
              tone={o.awaitingConfirmation ? 'warning' : undefined}
            />
            <StatCard
              label={t('portal.overview.pendingRequests')}
              value={f.number(o.pendingRequests)}
              icon={PackageCheckIcon}
              to="/portal/requests"
            />
            <StatCard
              label={t('portal.overview.openIssues')}
              value={f.number(o.openIssues)}
              icon={TriangleAlertIcon}
              to="/portal/issues"
              tone={o.openIssues ? 'warning' : undefined}
            />
            <StatCard
              label={t('portal.overview.openComplaints')}
              value={f.number(o.openComplaints)}
              icon={MessageSquareWarningIcon}
              to="/portal/complaints"
            />
          </section>

          {o.balance && (
            <Card>
              <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
                <div className="flex-1">
                  <p className="text-muted-foreground text-sm">{t('portal.balance.outstanding')}</p>
                  <p className="tabular text-2xl font-semibold">
                    {f.money(o.balance.outstanding, o.balance.currency)}
                  </p>
                  {Number(o.balance.overdue) > 0 && (
                    <p className="text-destructive mt-1 text-sm">
                      {t('portal.balance.overdueAmount', {
                        amount: f.money(o.balance.overdue, o.balance.currency),
                      })}
                    </p>
                  )}
                </div>
                <Button variant="outline" asChild>
                  <Link to="/portal/invoices">{t('portal.balance.viewInvoices')}</Link>
                </Button>
              </CardContent>
            </Card>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t('portal.overview.upcoming')}</CardTitle>
              </CardHeader>
              <CardContent>
                {o.upcomingCollections.length === 0 ? (
                  <EmptyState
                    icon={CalendarClockIcon}
                    title={t('portal.overview.noUpcoming')}
                    className="py-6"
                  />
                ) : (
                  <ul className="divide-y">
                    {o.upcomingCollections.map((u) => (
                      <li key={`${u.kind}-${u.id}`} className="flex items-center gap-3 py-2.5">
                        <CalendarClockIcon className="text-muted-foreground size-4 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <Link
                            to={
                              u.kind === 'ORDER' ? `/portal/orders/${u.id}` : '/portal/requests'
                            }
                            className="tabular text-primary text-sm font-medium hover:underline"
                          >
                            {u.number}
                          </Link>
                          <p className="text-muted-foreground text-xs">
                            {u.date ? f.date(u.date) : t('portal.overview.dateToBeConfirmed')}
                          </p>
                        </div>
                        <Badge variant={u.kind === 'ORDER' ? 'success' : 'warning'}>
                          {u.kind === 'ORDER'
                            ? t('portal.overview.scheduled')
                            : t('requestStatus.REQUESTED')}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('portal.overview.recentDeliveries')}</CardTitle>
              </CardHeader>
              <CardContent>
                {o.recentDeliveries.length === 0 ? (
                  <EmptyState
                    icon={TruckIcon}
                    title={t('portal.deliveries.empty')}
                    className="py-6"
                  />
                ) : (
                  <ul className="divide-y">
                    {o.recentDeliveries.map((d) => (
                      <li key={d.stopId} className="flex items-center gap-3 py-2.5">
                        <TruckIcon className="text-muted-foreground size-4 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <Link
                            to={`/portal/orders/${d.order.id}`}
                            className="tabular text-primary text-sm font-medium hover:underline"
                          >
                            {d.order.orderNumber}
                          </Link>
                          <p className="text-muted-foreground truncate text-xs">
                            {[d.completedAt && f.dateTime(d.completedAt), d.recipientName]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                        <span className="tabular text-sm">
                          {t('portal.common.pieces', { count: d.pieces })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t('portal.overview.inProgress')}</CardTitle>
            </CardHeader>
            <CardContent>
              {o.activeOrderList.length === 0 ? (
                <EmptyState
                  icon={ClipboardListIcon}
                  title={t('portal.orders.emptyActive')}
                  className="py-6"
                />
              ) : (
                <ul className="divide-y">
                  {o.activeOrderList.map((order) => (
                    <li key={order.id}>
                      <button
                        type="button"
                        className="hover:bg-muted/60 flex w-full items-center gap-3 rounded-md px-1 py-2.5 text-left"
                        onClick={() => void navigate(`/portal/orders/${order.id}`)}
                      >
                        <span className="tabular w-36 shrink-0 text-sm font-medium">
                          {order.orderNumber}
                        </span>
                        <span className="text-muted-foreground hidden flex-1 truncate text-sm sm:block">
                          {order.location?.name}
                        </span>
                        <OrderStatusBadge status={order.status} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      )}
      <RequestCreateDialog open={requesting} onClose={() => setRequesting(false)} />
      <ComplaintCreateDialog open={complaining} onClose={() => setComplaining(false)} />
    </>
  );
}
