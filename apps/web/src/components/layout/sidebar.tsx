import { ChevronsLeftIcon, ChevronsRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';
import { LogoMark } from '@/components/common/logo';
import { Hint } from '@/components/ui/tooltip';
import { useAuth } from '@/features/auth/auth-context';
import { cn } from '@/lib/utils';
import { visibleNav } from './nav';
import { useNavConditions } from './use-nav-conditions';

export function SidebarNav({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const { canAny } = useAuth();
  const navConditions = useNavConditions();
  return (
    <nav
      aria-label={t('nav.main')}
      className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4"
    >
      {visibleNav(canAny, navConditions).map((group) => (
        <div key={group.labelKey}>
          {!collapsed && (
            <p className="text-sidebar-muted mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider">
              {t(group.labelKey)}
            </p>
          )}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const link = (
                <NavLink
                  to={item.to}
                  end={item.to === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-primary group flex h-9 items-center gap-3 rounded-md px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2',
                      isActive && 'bg-sidebar-accent text-sidebar-accent-foreground',
                      collapsed && 'justify-center px-0',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon
                        className={cn(
                          'size-[18px] shrink-0',
                          isActive
                            ? 'text-sidebar-primary'
                            : 'text-sidebar-muted group-hover:text-sidebar-accent-foreground',
                        )}
                      />
                      {!collapsed && <span className="truncate">{t(item.labelKey)}</span>}
                    </>
                  )}
                </NavLink>
              );
              return (
                <li key={item.to}>
                  {collapsed ? (
                    <Hint label={t(item.labelKey)} side="right">
                      {link}
                    </Hint>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function SidebarBrand({ collapsed }: { collapsed: boolean }) {
  const { session } = useAuth();
  const tenant = session?.tenant;
  return (
    <div
      className={cn(
        'border-sidebar-border flex h-14 shrink-0 items-center gap-2.5 border-b px-4',
        collapsed && 'justify-center px-0',
      )}
    >
      {tenant?.logoUrl ? (
        <img
          src={tenant.logoUrl}
          alt=""
          className="size-8 shrink-0 rounded-md bg-white object-contain p-0.5"
        />
      ) : (
        <LogoMark className="shrink-0" />
      )}
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold text-white">{tenant?.name ?? 'LinenFlow'}</p>
          <p className="text-sidebar-muted truncate text-[11px]">LinenFlow</p>
        </div>
      )}
    </div>
  );
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <aside
      className={cn(
        'bg-sidebar text-sidebar-foreground sticky top-0 hidden h-dvh shrink-0 flex-col transition-[width] duration-200 lg:flex',
        collapsed ? 'w-[68px]' : 'w-60',
      )}
    >
      <SidebarBrand collapsed={collapsed} />
      <SidebarNav collapsed={collapsed} />
      <div className="border-sidebar-border border-t p-3">
        <button
          type="button"
          onClick={onToggle}
          className={cn(
            'text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-xs transition',
            collapsed && 'justify-center px-0',
          )}
          aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
        >
          {collapsed ? (
            <ChevronsRightIcon className="size-4" />
          ) : (
            <ChevronsLeftIcon className="size-4" />
          )}
          {!collapsed && <span>{t('nav.collapse')}</span>}
        </button>
      </div>
    </aside>
  );
}
