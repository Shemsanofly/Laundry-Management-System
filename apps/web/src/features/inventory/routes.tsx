import * as React from 'react';
import { Outlet, type RouteObject } from 'react-router';
import type { RouteHandle } from '@/components/layout/breadcrumbs';
import { RequirePermission } from '@/features/auth/guards';

const InventoryPage = React.lazy(() =>
  import('./inventory-page').then((m) => ({ default: m.InventoryPage })),
);
const PurchaseOrdersPage = React.lazy(() =>
  import('./purchase-orders-page').then((m) => ({ default: m.PurchaseOrdersPage })),
);
const PurchaseOrderDetailPage = React.lazy(() =>
  import('./purchase-order-detail-page').then((m) => ({ default: m.PurchaseOrderDetailPage })),
);
const SuppliersPage = React.lazy(() =>
  import('./suppliers-page').then((m) => ({ default: m.SuppliersPage })),
);
const ExpensesPage = React.lazy(() =>
  import('./expenses-page').then((m) => ({ default: m.ExpensesPage })),
);
const UtilitiesPage = React.lazy(() =>
  import('./utilities-page').then((m) => ({ default: m.UtilitiesPage })),
);

const crumb = (key: string): RouteHandle => ({ crumb: key });

/** Screens of this module, mounted inside the app shell by `router.tsx`. */
export const inventoryRoutes: RouteObject[] = [
  {
    path: 'inventory',
    handle: crumb('nav.inventory'),
    element: (
      <RequirePermission anyOf={['inventory.view']}>
        <InventoryPage />
      </RequirePermission>
    ),
  },
  {
    path: 'purchase-orders',
    handle: crumb('nav.purchaseOrders'),
    element: (
      <RequirePermission anyOf={['purchase_orders.view']}>
        <Outlet />
      </RequirePermission>
    ),
    children: [
      { index: true, element: <PurchaseOrdersPage /> },
      {
        path: ':id',
        element: <PurchaseOrderDetailPage />,
        handle: crumb('purchaseOrders.detailCrumb'),
      },
    ],
  },
  {
    path: 'suppliers',
    handle: crumb('nav.suppliers'),
    element: (
      <RequirePermission anyOf={['suppliers.view']}>
        <SuppliersPage />
      </RequirePermission>
    ),
  },
  {
    path: 'expenses',
    handle: crumb('nav.expenses'),
    element: (
      <RequirePermission anyOf={['expenses.view']}>
        <ExpensesPage />
      </RequirePermission>
    ),
  },
  {
    path: 'utilities',
    handle: crumb('nav.utilities'),
    element: (
      <RequirePermission anyOf={['expenses.view', 'production.view', 'reports.view']}>
        <UtilitiesPage />
      </RequirePermission>
    ),
  },
];
