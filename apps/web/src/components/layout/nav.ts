import type { PermissionKey } from '@linenflow/shared';
import {
  BellIcon,
  Building2Icon,
  HomeIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  /** Shown when the user holds any of these permissions (none = everyone). */
  anyOf?: PermissionKey[];
  shortcut?: string;
}

export interface NavGroup {
  labelKey: string;
  items: NavItem[];
}

/**
 * Navigation for modules that exist. Modules from later phases are added here when their
 * screens ship — the menu never links to unfinished pages.
 */
export const NAV: NavGroup[] = [
  {
    labelKey: 'nav.group.workspace',
    items: [
      { to: '/', labelKey: 'nav.home', icon: HomeIcon, shortcut: 'G H' },
      { to: '/notifications', labelKey: 'nav.notifications', icon: BellIcon, shortcut: 'G N' },
    ],
  },
  {
    labelKey: 'nav.group.administration',
    items: [
      {
        to: '/users',
        labelKey: 'nav.users',
        icon: UsersIcon,
        anyOf: ['users.view'],
        shortcut: 'G U',
      },
      {
        to: '/roles',
        labelKey: 'nav.roles',
        icon: ShieldCheckIcon,
        anyOf: ['roles.view'],
        shortcut: 'G R',
      },
      {
        to: '/branches',
        labelKey: 'nav.branches',
        icon: Building2Icon,
        anyOf: ['branches.view'],
        shortcut: 'G B',
      },
      {
        to: '/audit-log',
        labelKey: 'nav.auditLog',
        icon: ScrollTextIcon,
        anyOf: ['audit_logs.view'],
        shortcut: 'G A',
      },
      {
        to: '/settings',
        labelKey: 'nav.settings',
        icon: SettingsIcon,
        anyOf: ['settings.view'],
        shortcut: 'G S',
      },
    ],
  },
];

export function visibleNav(canAny: (p: PermissionKey[]) => boolean): NavGroup[] {
  return NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.anyOf || canAny(i.anyOf)),
  })).filter((g) => g.items.length);
}
