import * as React from 'react';
import { createBrowserRouter, Outlet } from 'react-router';
import type { RouteHandle } from '@/components/layout/breadcrumbs';
import { AppShell } from '@/components/layout/app-shell';
import { RedirectIfAuthenticated, RequireAuth, RequirePermission } from '@/features/auth/guards';
import { LoginPage } from '@/features/auth/login-page';
import { HomePage } from '@/features/home/home-page';
import {
  NotFoundPage,
  PortalUnavailablePage,
  RouteErrorPage,
} from '@/features/system/system-pages';

// Screens are split into their own chunks and loaded on first visit.
const AuditLogPage = React.lazy(() =>
  import('@/features/audit/audit-log-page').then((m) => ({ default: m.AuditLogPage })),
);
const BranchesPage = React.lazy(() =>
  import('@/features/branches/branches-page').then((m) => ({ default: m.BranchesPage })),
);
const NotificationsPage = React.lazy(() =>
  import('@/features/notifications/notifications-page').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const ProfilePage = React.lazy(() =>
  import('@/features/profile/profile-page').then((m) => ({ default: m.ProfilePage })),
);
const RoleDetailPage = React.lazy(() =>
  import('@/features/roles/role-detail-page').then((m) => ({ default: m.RoleDetailPage })),
);
const RolesPage = React.lazy(() =>
  import('@/features/roles/roles-page').then((m) => ({ default: m.RolesPage })),
);
const SettingsPage = React.lazy(() =>
  import('@/features/settings/settings-page').then((m) => ({ default: m.SettingsPage })),
);
const UsersPage = React.lazy(() =>
  import('@/features/users/users-page').then((m) => ({ default: m.UsersPage })),
);
const SignupPage = React.lazy(() =>
  import('@/features/auth/signup-page').then((m) => ({ default: m.SignupPage })),
);
const ForgotPasswordPage = React.lazy(() =>
  import('@/features/auth/forgot-password-page').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = React.lazy(() =>
  import('@/features/auth/reset-password-page').then((m) => ({ default: m.ResetPasswordPage })),
);

const crumb = (key: string): RouteHandle => ({ crumb: key });

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    element: (
      <React.Suspense fallback={null}>
        <Outlet />
      </React.Suspense>
    ),
    children: [
      {
        element: <RedirectIfAuthenticated />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/signup', element: <SignupPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      // Reachable signed in or not: the link in the email must work in any browser state.
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/portal-unavailable', element: <PortalUnavailablePage /> },
      {
        element: <RequireAuth />,
        children: [
          {
            element: <AppShell />,
            errorElement: <RouteErrorPage />,
            children: [
              { index: true, element: <HomePage />, handle: crumb('nav.home') },
              {
                path: 'notifications',
                element: <NotificationsPage />,
                handle: crumb('nav.notifications'),
              },
              { path: 'profile', element: <ProfilePage />, handle: crumb('nav.profile') },
              {
                path: 'users',
                handle: crumb('nav.users'),
                element: (
                  <RequirePermission anyOf={['users.view']}>
                    <UsersPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'roles',
                handle: crumb('nav.roles'),
                element: (
                  <RequirePermission anyOf={['roles.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <RolesPage /> },
                  { path: ':id', element: <RoleDetailPage />, handle: crumb('roles.detailCrumb') },
                ],
              },
              {
                path: 'branches',
                handle: crumb('nav.branches'),
                element: (
                  <RequirePermission anyOf={['branches.view']}>
                    <BranchesPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'audit-log',
                handle: crumb('nav.auditLog'),
                element: (
                  <RequirePermission anyOf={['audit_logs.view']}>
                    <AuditLogPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'settings',
                handle: crumb('nav.settings'),
                element: (
                  <RequirePermission anyOf={['settings.view']}>
                    <SettingsPage />
                  </RequirePermission>
                ),
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
