import {
  ArrowLeftIcon,
  CompassIcon,
  LockIcon,
  LogOutIcon,
  StoreIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react';
import type * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { Logo } from '@/components/common/logo';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-context';

function Message({
  icon: Icon,
  code,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  code?: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <div className="bg-accent text-accent-foreground mb-4 flex size-14 items-center justify-center rounded-2xl">
        <Icon className="size-6" />
      </div>
      {code && (
        <p className="text-muted-foreground mb-1 font-mono text-xs tracking-widest">{code}</p>
      )}
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="text-muted-foreground mt-2 text-sm">{description}</p>
      {children && <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Message
      icon={CompassIcon}
      code="404"
      title={t('system.notFound.title')}
      description={t('system.notFound.description')}
    >
      <Button asChild>
        <Link to="/">
          <ArrowLeftIcon /> {t('system.backHome')}
        </Link>
      </Button>
    </Message>
  );
}

export function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <Message
      icon={LockIcon}
      code="403"
      title={t('system.forbidden.title')}
      description={t('system.forbidden.description')}
    >
      <Button asChild variant="outline">
        <Link to="/">
          <ArrowLeftIcon /> {t('system.backHome')}
        </Link>
      </Button>
    </Message>
  );
}

/** Customer (portal) accounts are recognised but the portal ships in a later phase. */
export function PortalUnavailablePage() {
  const { t } = useTranslation();
  const { logout, status } = useAuth();
  return (
    <div className="bg-muted/40 flex min-h-dvh flex-col items-center justify-center">
      <Logo className="mb-6" />
      <div className="bg-card rounded-2xl border shadow-sm">
        <Message
          icon={StoreIcon}
          title={t('system.portal.title')}
          description={t('system.portal.description')}
        >
          {status === 'authenticated' && (
            <Button variant="outline" onClick={() => void logout()}>
              <LogOutIcon /> {t('nav.signOut')}
            </Button>
          )}
        </Message>
      </div>
    </div>
  );
}

/** Router error boundary: renders crashes without exposing stack traces. */
export function RouteErrorPage() {
  const { t } = useTranslation();
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  if (import.meta.env.DEV) console.error(error);
  return (
    <Message
      icon={TriangleAlertIcon}
      title={t('system.crash.title')}
      description={t('system.crash.description')}
    >
      <Button onClick={() => window.location.reload()}>{t('system.crash.reload')}</Button>
      <Button asChild variant="outline">
        <a href="/">{t('system.backHome')}</a>
      </Button>
    </Message>
  );
}
