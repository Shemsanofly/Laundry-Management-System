import * as React from 'react';
import { createBrowserRouter, Outlet } from 'react-router';
import type { RouteHandle } from '@/components/layout/breadcrumbs';
import { AppShell } from '@/components/layout/app-shell';
import { RedirectIfAuthenticated, RequireAuth, RequirePermission } from '@/features/auth/guards';
import { serviceDeskRoutes } from '@/features/complaints/routes';
import { portalRoutes } from '@/features/portal/routes';
import { LoginPage } from '@/features/auth/login-page';
import { HomePage } from '@/features/home/home-page';
import { inventoryRoutes } from '@/features/inventory/routes';
import { peopleRoutes } from '@/features/people/routes';
import { productionRoutes } from '@/features/production/routes';
import { NotFoundPage, RouteErrorPage } from '@/features/system/system-pages';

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
const MessageLogPage = React.lazy(() =>
  import('@/features/settings/message-log-page').then((m) => ({ default: m.MessageLogPage })),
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
const CustomersPage = React.lazy(() =>
  import('@/features/customers/customers-page').then((m) => ({ default: m.CustomersPage })),
);
const CustomerDetailPage = React.lazy(() =>
  import('@/features/customers/customer-detail-page').then((m) => ({
    default: m.CustomerDetailPage,
  })),
);
const CatalogPage = React.lazy(() =>
  import('@/features/catalog/catalog-page').then((m) => ({ default: m.CatalogPage })),
);
const PriceListPage = React.lazy(() =>
  import('@/features/catalog/price-list-page').then((m) => ({ default: m.PriceListPage })),
);
const OrdersPage = React.lazy(() =>
  import('@/features/orders/orders-page').then((m) => ({ default: m.OrdersPage })),
);
const OrderNewPage = React.lazy(() =>
  import('@/features/orders/order-new-page').then((m) => ({ default: m.OrderNewPage })),
);
const OrderDetailPage = React.lazy(() =>
  import('@/features/orders/order-detail-page').then((m) => ({ default: m.OrderDetailPage })),
);
const DiscrepanciesPage = React.lazy(() =>
  import('@/features/orders/discrepancies-page').then((m) => ({ default: m.DiscrepanciesPage })),
);
const RunsPage = React.lazy(() =>
  import('@/features/logistics/runs-page').then((m) => ({ default: m.RunsPage })),
);
const RunDetailPage = React.lazy(() =>
  import('@/features/logistics/run-detail-page').then((m) => ({ default: m.RunDetailPage })),
);
const VehiclesPage = React.lazy(() =>
  import('@/features/logistics/vehicles-page').then((m) => ({ default: m.VehiclesPage })),
);
const ScanPage = React.lazy(() =>
  import('@/features/scanning/scan-page').then((m) => ({ default: m.ScanPage })),
);
const SyncPage = React.lazy(() =>
  import('@/features/offline/sync-page').then((m) => ({ default: m.SyncPage })),
);
const InvoicesPage = React.lazy(() =>
  import('@/features/finance/invoices-page').then((m) => ({ default: m.InvoicesPage })),
);
const InvoiceDetailPage = React.lazy(() =>
  import('@/features/finance/invoice-detail-page').then((m) => ({ default: m.InvoiceDetailPage })),
);
const CreditNotesPage = React.lazy(() =>
  import('@/features/finance/credit-notes-page').then((m) => ({ default: m.CreditNotesPage })),
);
const CreditNoteDetailPage = React.lazy(() =>
  import('@/features/finance/credit-notes-page').then((m) => ({
    default: m.CreditNoteDetailPage,
  })),
);
const QuotationsPage = React.lazy(() =>
  import('@/features/finance/quotations-page').then((m) => ({ default: m.QuotationsPage })),
);
const QuotationDetailPage = React.lazy(() =>
  import('@/features/finance/quotations-page').then((m) => ({
    default: m.QuotationDetailPage,
  })),
);
const QuotationNewPage = React.lazy(() =>
  import('@/features/finance/quotation-form-page').then((m) => ({ default: m.QuotationNewPage })),
);
const QuotationEditPage = React.lazy(() =>
  import('@/features/finance/quotation-form-page').then((m) => ({
    default: m.QuotationEditPage,
  })),
);
const RecurringInvoicesPage = React.lazy(() =>
  import('@/features/finance/recurring-invoices-page').then((m) => ({
    default: m.RecurringInvoicesPage,
  })),
);
const RecurringInvoiceDetailPage = React.lazy(() =>
  import('@/features/finance/recurring-invoices-page').then((m) => ({
    default: m.RecurringInvoiceDetailPage,
  })),
);
const RecurringInvoiceNewPage = React.lazy(() =>
  import('@/features/finance/recurring-invoice-form-page').then((m) => ({
    default: m.RecurringInvoiceNewPage,
  })),
);
const RecurringInvoiceEditPage = React.lazy(() =>
  import('@/features/finance/recurring-invoice-form-page').then((m) => ({
    default: m.RecurringInvoiceEditPage,
  })),
);
const PaymentsPage = React.lazy(() =>
  import('@/features/finance/payments-page').then((m) => ({ default: m.PaymentsPage })),
);
const PaymentRequestsPage = React.lazy(() =>
  import('@/features/payment-collection/payment-requests-page').then((m) => ({
    default: m.PaymentRequestsPage,
  })),
);
const ReportsPage = React.lazy(() =>
  import('@/features/reports/reports-page').then((m) => ({ default: m.ReportsPage })),
);

const SupportPage = React.lazy(() =>
  import('@/features/support/support-page').then((m) => ({ default: m.SupportPage })),
);
const SupportTicketPage = React.lazy(() =>
  import('@/features/support/support-page').then((m) => ({ default: m.SupportTicketPage })),
);
// The platform console (LinenFlow operators): its own bundle, session and query cache.
const PlatformApp = React.lazy(() =>
  import('@/features/platform/platform-app').then((m) => ({ default: m.PlatformApp })),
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
      // Operators sign in separately; a workspace session gives no access to the console.
      { path: '/platform/*', element: <PlatformApp /> },
      portalRoutes,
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
              { path: 'sync', element: <SyncPage />, handle: crumb('nav.sync') },
              {
                path: 'scan',
                handle: crumb('nav.scan'),
                element: (
                  <RequirePermission
                    anyOf={['orders.view', 'logistics.view_assigned', 'production.view']}
                  >
                    <ScanPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'orders',
                handle: crumb('nav.orders'),
                element: (
                  <RequirePermission anyOf={['orders.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <OrdersPage /> },
                  {
                    path: 'new',
                    handle: crumb('orders.newCrumb'),
                    element: (
                      <RequirePermission anyOf={['orders.create']}>
                        <OrderNewPage />
                      </RequirePermission>
                    ),
                  },
                  {
                    path: ':id',
                    element: <OrderDetailPage />,
                    handle: crumb('orders.detailCrumb'),
                  },
                ],
              },
              {
                path: 'discrepancies',
                handle: crumb('nav.discrepancies'),
                element: (
                  <RequirePermission anyOf={['linen_tracking.view']}>
                    <DiscrepanciesPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'logistics',
                handle: crumb('nav.logistics'),
                element: (
                  <RequirePermission anyOf={['logistics.view', 'logistics.view_assigned']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <RunsPage /> },
                  {
                    path: 'runs/:id',
                    element: <RunDetailPage />,
                    handle: crumb('logistics.runCrumb'),
                  },
                  {
                    path: 'vehicles',
                    handle: crumb('logistics.vehicles.title'),
                    element: (
                      <RequirePermission anyOf={['vehicles.view']}>
                        <VehiclesPage />
                      </RequirePermission>
                    ),
                  },
                ],
              },
              {
                path: 'customers',
                handle: crumb('nav.customers'),
                element: (
                  <RequirePermission anyOf={['customers.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <CustomersPage /> },
                  {
                    path: ':id',
                    element: <CustomerDetailPage />,
                    handle: crumb('customers.detailCrumb'),
                  },
                ],
              },
              {
                path: 'catalog',
                handle: crumb('nav.catalog'),
                element: (
                  <RequirePermission anyOf={['pricing.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <CatalogPage /> },
                  {
                    path: 'price-lists/:id',
                    element: <PriceListPage />,
                    handle: crumb('catalog.priceListCrumb'),
                  },
                ],
              },
              {
                path: 'invoices',
                handle: crumb('nav.invoices'),
                element: (
                  <RequirePermission anyOf={['invoices.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <InvoicesPage /> },
                  {
                    path: ':id',
                    element: <InvoiceDetailPage />,
                    handle: crumb('invoices.detailCrumb'),
                  },
                ],
              },
              {
                path: 'credit-notes',
                handle: crumb('nav.creditNotes'),
                element: (
                  <RequirePermission anyOf={['invoices.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <CreditNotesPage /> },
                  {
                    path: ':id',
                    element: <CreditNoteDetailPage />,
                    handle: crumb('creditNotes.detailCrumb'),
                  },
                ],
              },
              {
                path: 'quotations',
                handle: crumb('nav.quotations'),
                element: (
                  <RequirePermission anyOf={['quotations.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <QuotationsPage /> },
                  {
                    path: 'new',
                    handle: crumb('quotations.newCrumb'),
                    element: (
                      <RequirePermission anyOf={['quotations.create']}>
                        <QuotationNewPage />
                      </RequirePermission>
                    ),
                  },
                  {
                    path: ':id',
                    handle: crumb('quotations.detailCrumb'),
                    children: [
                      { index: true, element: <QuotationDetailPage /> },
                      {
                        path: 'edit',
                        handle: crumb('quotations.editCrumb'),
                        element: (
                          <RequirePermission anyOf={['quotations.edit']}>
                            <QuotationEditPage />
                          </RequirePermission>
                        ),
                      },
                    ],
                  },
                ],
              },
              {
                path: 'recurring-invoices',
                handle: crumb('nav.recurringInvoices'),
                element: (
                  <RequirePermission anyOf={['invoices.view']}>
                    <Outlet />
                  </RequirePermission>
                ),
                children: [
                  { index: true, element: <RecurringInvoicesPage /> },
                  {
                    path: 'new',
                    handle: crumb('recurringInvoices.newCrumb'),
                    element: (
                      <RequirePermission anyOf={['invoices.create']}>
                        <RecurringInvoiceNewPage />
                      </RequirePermission>
                    ),
                  },
                  {
                    path: ':id',
                    handle: crumb('recurringInvoices.detailCrumb'),
                    children: [
                      { index: true, element: <RecurringInvoiceDetailPage /> },
                      {
                        path: 'edit',
                        handle: crumb('recurringInvoices.editCrumb'),
                        element: (
                          <RequirePermission anyOf={['invoices.create']}>
                            <RecurringInvoiceEditPage />
                          </RequirePermission>
                        ),
                      },
                    ],
                  },
                ],
              },
              {
                path: 'payments',
                handle: crumb('nav.payments'),
                element: (
                  <RequirePermission anyOf={['payments.view']}>
                    <PaymentsPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'payment-requests',
                handle: crumb('nav.paymentRequests'),
                element: (
                  <RequirePermission anyOf={['payments.view']}>
                    <PaymentRequestsPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'reports',
                handle: crumb('nav.reports'),
                element: (
                  <RequirePermission anyOf={['reports.view']}>
                    <ReportsPage />
                  </RequirePermission>
                ),
              },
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
              {
                path: 'settings/messages',
                handle: crumb('messaging.log.title'),
                element: (
                  <RequirePermission anyOf={['settings.view']}>
                    <MessageLogPage />
                  </RequirePermission>
                ),
              },
              ...productionRoutes,
              ...inventoryRoutes,
              ...peopleRoutes,
              ...serviceDeskRoutes,
              {
                path: 'support',
                handle: crumb('nav.support'),
                children: [
                  { index: true, element: <SupportPage /> },
                  {
                    path: ':id',
                    element: <SupportTicketPage />,
                    handle: crumb('support.detailCrumb'),
                  },
                ],
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
