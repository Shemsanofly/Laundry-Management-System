import { MenuIcon, SearchIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { OfflineSync } from '@/features/offline/offline-sync';
import { SyncIndicator } from '@/features/offline/sync-indicator';
import { useHotkeys } from '@/hooks/use-hotkeys';
import { Breadcrumbs } from './breadcrumbs';
import { CommandPalette } from './command-palette';
import { NAV } from './nav';
import { NotificationBell } from './notification-bell';
import { ShortcutsDialog } from './shortcuts-dialog';
import { SubscriptionBanner } from './subscription-banner';
import { Sidebar, SidebarBrand, SidebarNav } from './sidebar';
import { useRealtime } from './use-realtime';
import { UserMenu } from './user-menu';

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

const SIDEBAR_KEY = 'lf.sidebar.collapsed';

export function AppShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = React.useState(() => localStorage.getItem(SIDEBAR_KEY) === '1');
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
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
          <SyncIndicator />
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
        <SubscriptionBanner />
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

      <OfflineSync />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}
