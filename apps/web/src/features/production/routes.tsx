import * as React from 'react';
import { Outlet, type RouteObject } from 'react-router';
import type { RouteHandle } from '@/components/layout/breadcrumbs';
import { RequirePermission } from '@/features/auth/guards';
import { RedirectWithId } from './redirect';

const ProductionPage = React.lazy(() =>
  import('./production-page').then((m) => ({ default: m.ProductionPage })),
);
const BatchDetailPage = React.lazy(() =>
  import('./batch-detail-page').then((m) => ({ default: m.BatchDetailPage })),
);
const MachinesPage = React.lazy(() =>
  import('./machines-page').then((m) => ({ default: m.MachinesPage })),
);
const MachineDetailPage = React.lazy(() =>
  import('./machine-detail-page').then((m) => ({ default: m.MachineDetailPage })),
);
const QualityPage = React.lazy(() =>
  import('./quality-page').then((m) => ({ default: m.QualityPage })),
);
const InspectionDetailPage = React.lazy(() =>
  import('./inspection-detail-page').then((m) => ({ default: m.InspectionDetailPage })),
);

const crumb = (key: string): RouteHandle => ({ crumb: key });

/** Screens of this module, mounted inside the app shell by `router.tsx`. */
export const productionRoutes: RouteObject[] = [
  {
    path: 'production',
    handle: crumb('nav.production'),
    children: [
      {
        index: true,
        element: (
          <RequirePermission anyOf={['production.view']}>
            <ProductionPage />
          </RequirePermission>
        ),
      },
      {
        path: 'batches/:id',
        handle: crumb('production.batch.crumb'),
        element: (
          <RequirePermission anyOf={['production.view']}>
            <BatchDetailPage />
          </RequirePermission>
        ),
      },
      { path: 'machines/:id', element: <RedirectWithId to="/machines" /> },
      { path: 'quality/:id', element: <RedirectWithId to="/quality" /> },
    ],
  },
  {
    path: 'machines',
    handle: crumb('nav.machines'),
    element: (
      <RequirePermission anyOf={['machines.view']}>
        <Outlet />
      </RequirePermission>
    ),
    children: [
      { index: true, element: <MachinesPage /> },
      { path: ':id', element: <MachineDetailPage />, handle: crumb('machines.crumb') },
    ],
  },
  {
    path: 'quality',
    handle: crumb('nav.quality'),
    element: (
      <RequirePermission anyOf={['quality.view']}>
        <Outlet />
      </RequirePermission>
    ),
    children: [
      { index: true, element: <QualityPage /> },
      { path: ':id', element: <InspectionDetailPage />, handle: crumb('quality.crumb') },
    ],
  },
];
