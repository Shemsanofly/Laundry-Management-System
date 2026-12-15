import * as React from 'react';
import type { RouteObject } from 'react-router';
import { RequireCustomer, RequirePermission } from '@/features/auth/guards';
import { NotFoundPage, RouteErrorPage } from '@/features/system/system-pages';
import { PortalLayout } from './portal-layout';

const lazy = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  React.lazy(() => load().then((m) => ({ default: m[name] })));

const OverviewPage = lazy(() => import('./overview-page'), 'PortalOverviewPage');
const OrdersPage = lazy(() => import('./orders-page'), 'PortalOrdersPage');
const OrderDetailPage = lazy(() => import('./order-detail-page'), 'PortalOrderDetailPage');
const DeliveriesPage = lazy(() => import('./deliveries-page'), 'PortalDeliveriesPage');
const RequestsPage = lazy(() => import('./requests-page'), 'PortalRequestsPage');
const ComplaintsPage = lazy(() => import('./complaints-page'), 'PortalComplaintsPage');
const ComplaintDetailPage = lazy(
  () => import('./complaint-detail-page'),
  'PortalComplaintDetailPage',
);
const IssuesPage = lazy(() => import('./issues-page'), 'PortalIssuesPage');
const InvoicesPage = lazy(() => import('./invoices-page'), 'PortalInvoicesPage');
const StatementPage = lazy(() => import('./statement-page'), 'PortalStatementPage');
const QuotationsPage = lazy(() => import('./quotations-page'), 'PortalQuotationsPage');
const AgreementsPage = lazy(() => import('./agreements-page'), 'PortalAgreementsPage');
const ReportsPage = lazy(() => import('./reports-page'), 'PortalReportsPage');
const NotificationsPage = lazy(
  () => import('@/features/notifications/notifications-page'),
  'NotificationsPage',
);
const ProfilePage = lazy(() => import('@/features/profile/profile-page'), 'ProfilePage');

/** The customer portal, mounted at /portal by `router.tsx`: portal accounts only. */
export const portalRoutes: RouteObject = {
  path: '/portal',
  element: <RequireCustomer />,
  children: [
    {
      element: <PortalLayout />,
      errorElement: <RouteErrorPage />,
      children: [
        { index: true, element: <OverviewPage /> },
        { path: 'orders', element: <OrdersPage /> },
        { path: 'orders/:id', element: <OrderDetailPage /> },
        { path: 'deliveries', element: <DeliveriesPage /> },
        { path: 'requests', element: <RequestsPage /> },
        { path: 'complaints', element: <ComplaintsPage /> },
        { path: 'complaints/:id', element: <ComplaintDetailPage /> },
        { path: 'issues', element: <IssuesPage /> },
        {
          path: 'invoices',
          element: (
            <RequirePermission anyOf={['portal_billing.view']}>
              <InvoicesPage />
            </RequirePermission>
          ),
        },
        {
          path: 'statement',
          element: (
            <RequirePermission anyOf={['portal_billing.view']}>
              <StatementPage />
            </RequirePermission>
          ),
        },
        {
          path: 'quotations',
          element: (
            <RequirePermission anyOf={['portal_billing.view']}>
              <QuotationsPage />
            </RequirePermission>
          ),
        },
        { path: 'agreements', element: <AgreementsPage /> },
        { path: 'reports', element: <ReportsPage /> },
        { path: 'notifications', element: <NotificationsPage /> },
        { path: 'profile', element: <ProfilePage /> },
        { path: '*', element: <NotFoundPage /> },
      ],
    },
  ],
};
