import * as React from 'react';
import { Outlet, type RouteObject } from 'react-router';
import type { RouteHandle } from '@/components/layout/breadcrumbs';
import { RequirePermission } from '@/features/auth/guards';

const ComplaintsPage = React.lazy(() =>
  import('./complaints-page').then((m) => ({ default: m.ComplaintsPage })),
);
const ComplaintDetailPage = React.lazy(() =>
  import('./complaint-detail-page').then((m) => ({ default: m.ComplaintDetailPage })),
);
const CollectionRequestsPage = React.lazy(() =>
  import('@/features/collection-requests/requests-page').then((m) => ({
    default: m.CollectionRequestsPage,
  })),
);

const crumb = (key: string): RouteHandle => ({ crumb: key });

/** Staff side of the customer portal: complaints and collection requests (inside the app shell). */
export const serviceDeskRoutes: RouteObject[] = [
  {
    path: 'complaints',
    handle: crumb('nav.complaints'),
    element: (
      <RequirePermission anyOf={['complaints.view']}>
        <Outlet />
      </RequirePermission>
    ),
    children: [
      { index: true, element: <ComplaintsPage /> },
      { path: ':id', element: <ComplaintDetailPage />, handle: crumb('complaints.detailCrumb') },
    ],
  },
  {
    path: 'collection-requests',
    handle: crumb('nav.collectionRequests'),
    element: (
      <RequirePermission anyOf={['orders.view']}>
        <CollectionRequestsPage />
      </RequirePermission>
    ),
  },
];
