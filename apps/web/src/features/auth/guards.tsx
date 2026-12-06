import type { PermissionKey } from '@linenflow/shared';
import { useTranslation } from 'react-i18next';
import type * as React from 'react';
import { ForbiddenPage } from '@/features/system/system-pages';
import { Navigate, Outlet, useLocation } from 'react-router';
import { LogoMark } from '@/components/common/logo';
import { useAuth } from './auth-context';

function FullPageLoader() {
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

export function RequireAuth() {
  const { status, session } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'anonymous') {
    const next = location.pathname + location.search;
    return (
      <Navigate to={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`} replace />
    );
  }
  // Customer-portal accounts get the portal, never the back office.
  if (session?.user.role.audience === 'CUSTOMER') return <Navigate to="/portal" replace />;
  return <Outlet />;
}

/** The customer portal: portal accounts only. Staff are sent back to the back office. */
export function RequireCustomer() {
  const { status, session } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'anonymous') {
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  if (session?.user.role.audience !== 'CUSTOMER') return <Navigate to="/" replace />;
  return <Outlet />;
}

export function RedirectIfAuthenticated() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'authenticated') {
    const next = new URLSearchParams(location.search).get('next');
    // Only allow internal redirects (prevents open-redirect via ?next=).
    const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
    return <Navigate to={safe} replace />;
  }
  return <Outlet />;
}

/** Route-level permission gate (UI only; every API call is authorised server-side). */
export function RequirePermission({
  anyOf,
  children,
}: {
  anyOf: PermissionKey[];
  children: React.ReactNode;
}) {
  const { canAny } = useAuth();
  return canAny(anyOf) ? children : <ForbiddenPage />;
}
