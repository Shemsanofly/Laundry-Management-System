import {
  BarChart3Icon,
  CheckIcon,
  ClipboardListIcon,
  FileSignatureIcon,
  FileTextIcon,
  LanguagesIcon,
  LayoutDashboardIcon,
  MenuIcon,
  MessageSquareWarningIcon,
  PackageCheckIcon,
  ReceiptIcon,
  ScrollTextIcon,
  TriangleAlertIcon,
  TruckIcon,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation } from 'react-router';
import type { PermissionKey } from '@linenflow/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { NotificationBell } from '@/components/layout/notification-bell';
import { useRealtime } from '@/components/layout/use-realtime';
import { UserMenu } from '@/components/layout/user-menu';
import { useAuth } from '@/features/auth/auth-context';
import { useChangeLanguage } from '@/features/profile/use-change-language';
import { LANGUAGES } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { portalKeys } from './queries';
import type { PortalAccountDto } from './types';

interface PortalNavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
  permission?: PermissionKey;
}

const PORTAL_NAV: PortalNavItem[] = [
  { to: '/portal', labelKey: 'portal.nav.overview', icon: LayoutDashboardIcon, end: true },
  { to: '/portal/orders', labelKey: 'portal.nav.orders', icon: ClipboardListIcon },
  { to: '/portal/deliveries', labelKey: 'portal.nav.deliveries', icon: TruckIcon },
  { to: '/portal/requests', labelKey: 'portal.nav.requests', icon: PackageCheckIcon },
  { to: '/portal/complaints', labelKey: 'portal.nav.complaints', icon: MessageSquareWarningIcon },
  { to: '/portal/issues', labelKey: 'portal.nav.issues', icon: TriangleAlertIcon },
  {
    to: '/portal/invoices',
    labelKey: 'portal.nav.invoices',
    icon: ReceiptIcon,
    permission: 'portal_billing.view',
  },
  {
    to: '/portal/statement',
    labelKey: 'portal.nav.statement',
    icon: ScrollTextIcon,
    permission: 'portal_billing.view',
  },
  {
    to: '/portal/quotations',
    labelKey: 'portal.nav.quotations',
    icon: FileTextIcon,
    permission: 'portal_billing.view',
  },
  { to: '/portal/agreements', labelKey: 'portal.nav.agreements', icon: FileSignatureIcon },
  { to: '/portal/reports', labelKey: 'portal.nav.reports', icon: BarChart3Icon },
];

function PageSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-4" role="status" aria-label={t('common.loading')}>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-80" />
      <Skeleton className="mt-2 h-72 w-full rounded-xl" />
    </div>
  );
}

/** A HEX brand colour is used as the accent of the portal header; anything else is ignored. */
const HEX = /^#[0-9a-fA-F]{6}$/;

function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const changeLanguage = useChangeLanguage();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <span className="sr-only">{t('language.label')}</span>
          <LanguagesIcon aria-hidden />
          <span className="hidden uppercase sm:inline">{i18n.language}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {LANGUAGES.map((l) => (
          <DropdownMenuItem key={l.code} onSelect={() => changeLanguage(l.code)}>
            {l.label}
            {i18n.language === l.code && <CheckIcon className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NavItems({ items, onNavigate }: { items: PortalNavItem[]; onNavigate?: () => void }) {
  const { t } = useTranslation();
  return items.map((item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          isActive
            ? 'bg-primary/10 text-primary'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )
      }
    >
      <item.icon className="size-4" />
      {t(item.labelKey)}
    </NavLink>
  ));
}

/** The customer portal: the laundry's branding, the customer's own navigation, no back office. */
export function PortalLayout() {
  const { t } = useTranslation();
  const { session, can } = useAuth();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = React.useState(false);
  useRealtime();
  const account = useQuery({
    queryKey: portalKeys.account,
    queryFn: () => api<PortalAccountDto>('/portal/account'),
    staleTime: 5 * 60_000,
  });
  const items = PORTAL_NAV.filter((i) => !i.permission || can(i.permission));
  const tenant = session?.tenant;
  const accent = tenant?.brandColor && HEX.test(tenant.brandColor) ? tenant.brandColor : undefined;

  const mainRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <div className="bg-muted/30 flex min-h-dvh flex-col">
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-50 rounded px-3 py-2 focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        {t('nav.skipToContent')}
      </a>
      <header
        className="bg-background/90 supports-[backdrop-filter]:bg-background/75 sticky top-0 z-30 border-b border-t-4 backdrop-blur"
        style={{ borderTopColor: accent ?? 'var(--primary)' }}
      >
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-3 sm:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={t('nav.openMenu')}
            onClick={() => setMenuOpen(true)}
          >
            <MenuIcon />
          </Button>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {tenant?.logoUrl ? (
              <img src={tenant.logoUrl} alt="" className="size-8 shrink-0 rounded object-contain" />
            ) : (
              <span
                className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-semibold"
                style={accent ? { backgroundColor: accent } : undefined}
                aria-hidden
              >
                {tenant?.name.slice(0, 1)}
              </span>
            )}
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold">{tenant?.name}</p>
              <p className="text-muted-foreground truncate text-xs">
                {account.data
                  ? t('portal.header.for', { customer: account.data.customer.name })
                  : t('portal.header.title')}
              </p>
            </div>
          </div>
          <LanguageSwitcher />
          <NotificationBell allHref="/portal/notifications" />
          <UserMenu profileHref="/portal/profile" subtitle={account.data?.customer.name} />
        </div>
        <nav
          aria-label={t('nav.main')}
          className="mx-auto hidden w-full max-w-6xl flex-wrap gap-1 px-4 pb-2 sm:px-6 lg:flex"
        >
          <NavItems items={items} />
        </nav>
      </header>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="w-72 max-w-[85vw] p-3">
          <SheetTitle className="px-2 pt-2">{tenant?.name}</SheetTitle>
          <SheetDescription className="px-2">{t('portal.header.title')}</SheetDescription>
          <nav aria-label={t('nav.main')} className="mt-2 grid gap-1">
            <NavItems items={items} onNavigate={() => setMenuOpen(false)} />
          </nav>
        </SheetContent>
      </Sheet>

      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        className="flex-1 px-4 py-6 outline-none sm:px-6 lg:py-8"
      >
        <div className="mx-auto w-full max-w-6xl">
          <React.Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </React.Suspense>
        </div>
      </main>
      <footer className="text-muted-foreground mx-auto w-full max-w-6xl px-4 pb-6 text-xs sm:px-6">
        {t('portal.footer', { tenant: tenant?.name ?? '' })}
      </footer>
    </div>
  );
}
