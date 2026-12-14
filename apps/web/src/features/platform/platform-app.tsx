/**
 * The platform console for LinenFlow's own operators, mounted at /platform/*. This module is the
 * console's lazy boundary (router.tsx loads it on demand), so workspace users never download it.
 * It brings its own auth context and query cache: nothing is shared with the workspace session.
 */
import type { PlatformPermission } from '@linenflow/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { SearchXIcon, ShieldXIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { LogoMark } from '@/components/common/logo';
import { EmptyState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { AccountPage } from './account-page';
import { AuditPage } from './audit-page';
import { ConsoleLayout, firstConsolePage } from './console-layout';
import { FlagsPage } from './flags-page';
import { HealthPage } from './health-page';
import { LoginPage } from './login-page';
import { OperatorsPage } from './operators-page';
import { OverviewPage } from './overview-page';
import { PlansPage } from './plans-page';
import { PlatformAuthProvider, platformQueryClient, usePlatformAuth } from './platform-auth';
import { RevenuePage } from './revenue-page';
import { SupportDetailPage, SupportListPage } from './support-pages';
import { TenantDetailPage } from './tenant-detail-page';
import { TenantsPage } from './tenants-page';

function Loader() {
  const { t } = useTranslation();
  return (
    <div
      className="flex min-h-dvh items-center justify-center"
      role="status"
      aria-label={t('common.loading')}
    >
      <LogoMark className="size-10 animate-pulse" />
    </div>
  );
}

function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={ShieldXIcon}
      title={t('platform.forbidden.title')}
      description={t('platform.forbidden.description')}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/platform">{t('platform.backToConsole')}</Link>
        </Button>
      }
    />
  );
}

function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={SearchXIcon}
      title={t('platform.notFound.title')}
      description={t('platform.notFound.description')}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/platform">{t('platform.backToConsole')}</Link>
        </Button>
      }
    />
  );
}

function RequireOperator({ children }: { children: React.ReactNode }) {
  const { status } = usePlatformAuth();
  const location = useLocation();
  if (status === 'loading') return <Loader />;
  if (status === 'anonymous')
    return (
      <Navigate
        to={`/platform/login?next=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  return children;
}

function RedirectIfOperator({ children }: { children: React.ReactNode }) {
  const { status, canAny } = usePlatformAuth();
  const location = useLocation();
  if (status === 'loading') return <Loader />;
  if (status === 'authenticated') {
    const next = new URLSearchParams(location.search).get('next');
    const safe = next && next.startsWith('/platform') && !next.startsWith('//') ? next : null;
    return <Navigate to={safe ?? firstConsolePage(canAny)} replace />;
  }
  return children;
}

/** Page gate (UI only: every platform API route checks the operator's permissions). */
function Gate({ anyOf, children }: { anyOf: PlatformPermission[]; children: React.ReactNode }) {
  const { canAny } = usePlatformAuth();
  return canAny(anyOf) ? children : <ForbiddenPage />;
}

function Home() {
  const { canAny } = usePlatformAuth();
  if (canAny(['tenants.view'])) return <OverviewPage />;
  return <Navigate to={firstConsolePage(canAny)} replace />;
}

export function PlatformApp() {
  return (
    <QueryClientProvider client={platformQueryClient}>
      <PlatformAuthProvider>
        <Routes>
          <Route
            path="login"
            element={
              <RedirectIfOperator>
                <LoginPage />
              </RedirectIfOperator>
            }
          />
          <Route
            element={
              <RequireOperator>
                <ConsoleLayout />
              </RequireOperator>
            }
          >
            <Route index element={<Home />} />
            <Route
              path="tenants"
              element={
                <Gate anyOf={['tenants.view']}>
                  <TenantsPage />
                </Gate>
              }
            />
            <Route
              path="tenants/:id"
              element={
                <Gate anyOf={['tenants.view']}>
                  <TenantDetailPage />
                </Gate>
              }
            />
            <Route
              path="plans"
              element={
                <Gate anyOf={['plans.manage', 'subscriptions.view']}>
                  <PlansPage />
                </Gate>
              }
            />
            <Route
              path="revenue"
              element={
                <Gate anyOf={['revenue.view']}>
                  <RevenuePage />
                </Gate>
              }
            />
            <Route
              path="support"
              element={
                <Gate anyOf={['support.view']}>
                  <SupportListPage />
                </Gate>
              }
            />
            <Route
              path="support/:id"
              element={
                <Gate anyOf={['support.view']}>
                  <SupportDetailPage />
                </Gate>
              }
            />
            <Route
              path="flags"
              element={
                <Gate anyOf={['flags.manage', 'health.view']}>
                  <FlagsPage />
                </Gate>
              }
            />
            <Route
              path="health"
              element={
                <Gate anyOf={['health.view']}>
                  <HealthPage />
                </Gate>
              }
            />
            <Route
              path="audit"
              element={
                <Gate anyOf={['audit.view']}>
                  <AuditPage />
                </Gate>
              }
            />
            <Route
              path="operators"
              element={
                <Gate anyOf={['operators.manage']}>
                  <OperatorsPage />
                </Gate>
              }
            />
            <Route path="account" element={<AccountPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </PlatformAuthProvider>
    </QueryClientProvider>
  );
}
