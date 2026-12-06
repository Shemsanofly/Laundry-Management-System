import * as React from 'react';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/components/layout/breadcrumbs';
import { RequirePermission } from '@/features/auth/guards';

const EmployeesPage = React.lazy(() =>
  import('./employees-page').then((m) => ({ default: m.EmployeesPage })),
);
const ShiftsPage = React.lazy(() =>
  import('./shifts-page').then((m) => ({ default: m.ShiftsPage })),
);
const AttendancePage = React.lazy(() =>
  import('./attendance-page').then((m) => ({ default: m.AttendancePage })),
);

const crumb = (key: string): RouteHandle => ({ crumb: key });

/** Screens of this module, mounted inside the app shell by `router.tsx`. */
export const peopleRoutes: RouteObject[] = [
  {
    path: 'employees',
    handle: crumb('nav.employees'),
    element: (
      <RequirePermission anyOf={['employees.view']}>
        <EmployeesPage />
      </RequirePermission>
    ),
  },
  {
    path: 'shifts',
    handle: crumb('nav.shifts'),
    element: (
      <RequirePermission anyOf={['employees.view']}>
        <ShiftsPage />
      </RequirePermission>
    ),
  },
  {
    path: 'attendance',
    handle: crumb('nav.attendance'),
    element: (
      <RequirePermission anyOf={['employees.view']}>
        <AttendancePage />
      </RequirePermission>
    ),
  },
];
