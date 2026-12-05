import { MenuIcon, SearchIcon, WifiOffIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useHotkeys } from '@/hooks/use-hotkeys';
import { Breadcrumbs } from './breadcrumbs';
import { CommandPalette } from './command-palette';
import { NAV } from './nav';
import { NotificationBell } from './notification-bell';
import { ShortcutsDialog } from './shortcuts-dialog';
import { Sidebar, SidebarBrand, SidebarNav } from './sidebar';
import { useRealtime } from './use-realtime';
import { UserMenu } from './user-menu';

function PageSkeleton() {
  return (
    <div className="grid gap-4" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-80" />
      <Skeleton className="mt-2 h-72 w-full rounded-xl" />
    </div>
  );
}

const SIDEBAR_KEY = 'lf.sidebar.collapsed';

function useOnline() {
  const [online, setOnline] = React.useState(() => navigator.onLine);
  React.useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function AppShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = React.useState(() => localStorage.getItem(SIDEBAR_KEY) === '1');
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const online = useOnline();
  useRealtime();

  const toggleSidebar = React.useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem(SIDEBAR_KEY, c ? '0' : '1');
      return !c;
    });
  }, []);

  const goTo: Record<string, () => void> = {};
  for (const item of NAV.flatMap((g) => g.items)) {
    if (item.shortcut) goTo[item.shortcut.toLowerCase()] = () => void navigate(item.to);
  }
  useHotkeys({
    'mod+k': () => setPaletteOpen((o) => !o),
    'mod+b': toggleSidebar,
    '?': () => setHelpOpen(true),
    ...goTo,
  });

  // Move focus to main content on navigation for screen-reader and keyboard users.
  const mainRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-50 rounded px-3 py-2 focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        {t('nav.skipToContent')}
      </a>
      <Sidebar collapsed={collapsed} onToggle={toggleSidebar} />

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="bg-sidebar text-sidebar-foreground w-72 max-w-[85vw] border-0 p-0 sm:max-w-72"
        >
          <SheetTitle className="sr-only">{t('nav.main')}</SheetTitle>
          <SheetDescription className="sr-only">{t('nav.main')}</SheetDescription>
          <SidebarBrand collapsed={false} />
          <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background/85 supports-[backdrop-filter]:bg-background/70 sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b px-3 backdrop-blur sm:px-5">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={t('nav.openMenu')}
            onClick={() => setMobileOpen(true)}
          >
            <MenuIcon />
          </Button>
          <div className="min-w-0 flex-1">
            <Breadcrumbs />
          </div>
          {!online && (
            <span
              role="status"
              className="bg-warning/15 dark:text-warning hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[oklch(0.5_0.12_65)] sm:flex"
            >
              <WifiOffIcon className="size-3.5" /> {t('common.offline')}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            className="text-muted-foreground hidden w-56 justify-start md:flex"
            onClick={() => setPaletteOpen(true)}
          >
            <SearchIcon />
            <span className="flex-1 text-left">{t('command.trigger')}</span>
            <Kbd>⌘K</Kbd>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label={t('command.trigger')}
            onClick={() => setPaletteOpen(true)}
          >
            <SearchIcon />
          </Button>
          <NotificationBell />
          <UserMenu />
        </header>
        <main
          id="main"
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

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}
