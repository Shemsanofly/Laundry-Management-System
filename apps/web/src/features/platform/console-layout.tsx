import type { PlatformPermission } from '@linenflow/shared';
import {
  ActivityIcon,
  BarChart3Icon,
  Building2Icon,
  CheckIcon,
  FlagIcon,
  KeyRoundIcon,
  LanguagesIcon,
  LayersIcon,
  LifeBuoyIcon,
  LogOutIcon,
  MenuIcon,
  MoonIcon,
  ScrollTextIcon,
  ShieldIcon,
  SunIcon,
  UserCogIcon,
  WalletIcon,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { LogoMark } from '@/components/common/logo';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { LANGUAGES, setLanguage } from '@/i18n';
import { useTheme } from '@/lib/theme';
import { cn, initials } from '@/lib/utils';
import { usePlatformAuth } from './platform-auth';

interface ConsoleNavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  /** Shown when the operator holds any of these (none = every operator). */
  anyOf?: PlatformPermission[];
}

export const CONSOLE_NAV: ConsoleNavItem[] = [
  {
    to: '/platform',
    labelKey: 'platform.nav.overview',
    icon: BarChart3Icon,
    anyOf: ['tenants.view'],
  },
  {
    to: '/platform/tenants',
    labelKey: 'platform.nav.tenants',
    icon: Building2Icon,
    anyOf: ['tenants.view'],
  },
  {
    to: '/platform/plans',
    labelKey: 'platform.nav.plans',
    icon: LayersIcon,
    anyOf: ['plans.manage', 'subscriptions.view'],
  },
  {
    to: '/platform/revenue',
    labelKey: 'platform.nav.revenue',
    icon: WalletIcon,
    anyOf: ['revenue.view'],
  },
  {
    to: '/platform/support',
    labelKey: 'platform.nav.support',
    icon: LifeBuoyIcon,
    anyOf: ['support.view'],
  },
  {
    to: '/platform/flags',
    labelKey: 'platform.nav.flags',
    icon: FlagIcon,
    anyOf: ['flags.manage', 'health.view'],
  },
  {
    to: '/platform/health',
    labelKey: 'platform.nav.health',
    icon: ActivityIcon,
    anyOf: ['health.view'],
  },
  {
    to: '/platform/audit',
    labelKey: 'platform.nav.audit',
    icon: ScrollTextIcon,
    anyOf: ['audit.view'],
  },
  {
    to: '/platform/operators',
    labelKey: 'platform.nav.operators',
    icon: UserCogIcon,
    anyOf: ['operators.manage'],
  },
];

/** The first page an operator may open (BILLING has no overview, for example). */
export function firstConsolePage(canAny: (p: PlatformPermission[]) => boolean): string {
  return CONSOLE_NAV.find((i) => !i.anyOf || canAny(i.anyOf))?.to ?? '/platform/account';
}

function ConsoleNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { canAny } = usePlatformAuth();
  return (
    <nav
      aria-label={t('platform.nav.label')}
      className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-3"
    >
      {CONSOLE_NAV.filter((i) => !i.anyOf || canAny(i.anyOf)).map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/platform'}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex h-9 items-center gap-3 rounded-md px-2.5 text-sm font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400',
              isActive && 'bg-white/10 text-white',
            )
          }
        >
          {({ isActive }) => (
            <>
              <item.icon
                className={cn(
                  'size-[18px] shrink-0',
                  isActive ? 'text-amber-400' : 'text-slate-400',
                )}
              />
              <span className="truncate">{t(item.labelKey)}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

function Brand() {
  const { t } = useTranslation();
  return (
    <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-white/10 px-4">
      <LogoMark className="shrink-0" />
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-semibold text-white">LinenFlow</p>
        <p className="truncate text-[11px] font-medium uppercase tracking-wider text-amber-400">
          {t('platform.badge')}
        </p>
      </div>
    </div>
  );
}

function AccountMenu() {
  const { t, i18n } = useTranslation();
  const { session, logout } = usePlatformAuth();
  const { resolved, setTheme } = useTheme();
  const navigate = useNavigate();
  if (!session) return null;
  const { operator } = session;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="focus-visible:ring-ring/40 rounded-full p-0.5 outline-none focus-visible:ring-[3px]"
        >
          <span className="sr-only">{t('platform.account.menu')}</span>
          <Avatar aria-hidden>
            <AvatarFallback className="bg-amber-100 text-amber-900">
              {initials(operator.name)}
            </AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="text-foreground truncate text-sm font-medium">{operator.name}</p>
          <p className="truncate text-xs">{operator.email}</p>
          <p className="mt-1 truncate text-xs text-amber-700 dark:text-amber-400">
            {t(`platform.roles.${operator.role}`)}
          </p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate('/platform/account')}>
          <KeyRoundIcon /> {t('platform.nav.account')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}>
          {resolved === 'dark' ? <SunIcon /> : <MoonIcon />}
          {resolved === 'dark' ? t('theme.light') : t('theme.dark')}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <LanguagesIcon className="text-muted-foreground size-4" /> {t('language.label')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {LANGUAGES.map((l) => (
              <DropdownMenuItem key={l.code} onSelect={() => void setLanguage(l.code)}>
                {l.label}
                {i18n.language === l.code && <CheckIcon className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() =>
            void logout().then(
              () => navigate('/platform/login'),
              () => toast.error(t('errors.generic')),
            )
          }
        >
          <LogOutIcon /> {t('auth.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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

/** Shell of the platform console: dark slate sidebar with an amber accent, distinct from workspaces. */
export function ConsoleLayout() {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const location = useLocation();
  const mainRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [location.pathname]);
  return (
    <div className="flex min-h-dvh">
      <a
        href="#console-main"
        className="sr-only z-50 rounded bg-amber-400 px-3 py-2 text-slate-950 focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        {t('nav.skipToContent')}
      </a>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col bg-slate-950 lg:flex">
        <Brand />
        <ConsoleNav />
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="w-72 max-w-[85vw] border-0 bg-slate-950 p-0 sm:max-w-72"
        >
          <SheetTitle className="sr-only">{t('platform.nav.label')}</SheetTitle>
          <SheetDescription className="sr-only">{t('platform.nav.label')}</SheetDescription>
          <Brand />
          <ConsoleNav onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background/85 sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b px-3 backdrop-blur sm:px-5">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={t('nav.openMenu')}
            onClick={() => setOpen(true)}
          >
            <MenuIcon />
          </Button>
          <Badge className="gap-1 border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
            <ShieldIcon className="size-3" aria-hidden />
            {t('platform.badge')}
          </Badge>
          <p className="text-muted-foreground hidden truncate text-xs md:block">
            {t('platform.auditedNotice')}
          </p>
          <div className="flex-1" />
          <AccountMenu />
        </header>
        <main
          id="console-main"
          ref={mainRef}
          tabIndex={-1}
          className="flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8"
        >
          <div className="mx-auto w-full max-w-7xl">
            <React.Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </React.Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
