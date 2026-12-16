import type { PermissionKey } from '@linenflow/shared';
import {
  AlertTriangleIcon,
  BarChart3Icon,
  BellIcon,
  BoxesIcon,
  Building2Icon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  ContactIcon,
  FactoryIcon,
  FileMinusIcon,
  FileSignatureIcon,
  RepeatIcon,
  FileTextIcon,
  GaugeIcon,
  HomeIcon,
  HotelIcon,
  IdCardIcon,
  ReceiptIcon,
  ScanLineIcon,
  MessageSquareWarningIcon,
  PackageCheckIcon,
  ShoppingCartIcon,
  SmartphoneIcon,
  TimerIcon,
  WalletIcon,
  WashingMachineIcon,
  TagsIcon,
  TruckIcon,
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
  /** Shown only while this workspace condition holds (see useNavConditions). */
  when?: NavCondition;
  shortcut?: string;
}

/** Runtime conditions a menu item can depend on, beyond permissions. */
export type NavCondition = 'paymentCollection';
export type NavConditions = Partial<Record<NavCondition, boolean>>;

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
    labelKey: 'nav.group.operations',
    items: [
      {
        to: '/orders',
        labelKey: 'nav.orders',
        icon: ClipboardListIcon,
        anyOf: ['orders.view'],
        shortcut: 'G O',
      },
      {
        to: '/production',
        labelKey: 'nav.production',
        icon: FactoryIcon,
        anyOf: ['production.view'],
        shortcut: 'G W',
      },
      {
        to: '/machines',
        labelKey: 'nav.machines',
        icon: WashingMachineIcon,
        anyOf: ['machines.view'],
        shortcut: 'G M',
      },
      {
        to: '/quality',
        labelKey: 'nav.quality',
        icon: ClipboardCheckIcon,
        anyOf: ['quality.view'],
        shortcut: 'G Q',
      },
      {
        to: '/logistics',
        labelKey: 'nav.logistics',
        icon: TruckIcon,
        anyOf: ['logistics.view', 'logistics.view_assigned'],
        shortcut: 'G L',
      },
      {
        to: '/scan',
        labelKey: 'nav.scan',
        icon: ScanLineIcon,
        anyOf: ['orders.view', 'logistics.view_assigned', 'production.view'],
        shortcut: 'G F',
      },
      {
        to: '/collection-requests',
        labelKey: 'nav.collectionRequests',
        icon: PackageCheckIcon,
        anyOf: ['orders.view'],
      },
      {
        to: '/discrepancies',
        labelKey: 'nav.discrepancies',
        icon: AlertTriangleIcon,
        anyOf: ['linen_tracking.view'],
      },
    ],
  },
  {
    labelKey: 'nav.group.commercial',
    items: [
      {
        to: '/customers',
        labelKey: 'nav.customers',
        icon: HotelIcon,
        anyOf: ['customers.view'],
        shortcut: 'G C',
      },
      {
        to: '/complaints',
        labelKey: 'nav.complaints',
        icon: MessageSquareWarningIcon,
        anyOf: ['complaints.view'],
      },
      {
        to: '/catalog',
        labelKey: 'nav.catalog',
        icon: TagsIcon,
        anyOf: ['pricing.view'],
        shortcut: 'G K',
      },
    ],
  },
  {
    labelKey: 'nav.group.supply',
    items: [
      { to: '/inventory', labelKey: 'nav.inventory', icon: BoxesIcon, anyOf: ['inventory.view'] },
      {
        to: '/purchase-orders',
        labelKey: 'nav.purchaseOrders',
        icon: ShoppingCartIcon,
        anyOf: ['purchase_orders.view'],
      },
      {
        to: '/suppliers',
        labelKey: 'nav.suppliers',
        icon: ContactIcon,
        anyOf: ['suppliers.view'],
      },
    ],
  },
  {
    labelKey: 'nav.group.finance',
    items: [
      {
        to: '/invoices',
        labelKey: 'nav.invoices',
        icon: FileTextIcon,
        anyOf: ['invoices.view'],
        shortcut: 'G I',
      },
      {
        to: '/credit-notes',
        labelKey: 'nav.creditNotes',
        icon: FileMinusIcon,
        anyOf: ['invoices.view'],
      },
      {
        to: '/recurring-invoices',
        labelKey: 'nav.recurringInvoices',
        icon: RepeatIcon,
        anyOf: ['invoices.view'],
      },
      {
        to: '/quotations',
        labelKey: 'nav.quotations',
        icon: FileSignatureIcon,
        anyOf: ['quotations.view'],
      },
      {
        to: '/payments',
        labelKey: 'nav.payments',
        icon: ReceiptIcon,
        anyOf: ['payments.view'],
        shortcut: 'G P',
      },
      {
        to: '/payment-requests',
        labelKey: 'nav.paymentRequests',
        icon: SmartphoneIcon,
        anyOf: ['payments.view'],
        when: 'paymentCollection',
      },
      {
        to: '/expenses',
        labelKey: 'nav.expenses',
        icon: WalletIcon,
        anyOf: ['expenses.view'],
        shortcut: 'G X',
      },
      {
        to: '/utilities',
        labelKey: 'nav.utilities',
        icon: GaugeIcon,
        anyOf: ['expenses.view', 'production.view', 'reports.view'],
      },
      {
        to: '/reports',
        labelKey: 'nav.reports',
        icon: BarChart3Icon,
        anyOf: ['reports.view'],
        shortcut: 'G T',
      },
    ],
  },
  {
    labelKey: 'nav.group.people',
    items: [
      {
        to: '/employees',
        labelKey: 'nav.employees',
        icon: IdCardIcon,
        anyOf: ['employees.view'],
        shortcut: 'G E',
      },
      {
        to: '/shifts',
        labelKey: 'nav.shifts',
        icon: CalendarClockIcon,
        anyOf: ['employees.view'],
      },
      {
        to: '/attendance',
        labelKey: 'nav.attendance',
        icon: TimerIcon,
        anyOf: ['employees.view'],
      },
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

export function visibleNav(
  canAny: (p: PermissionKey[]) => boolean,
  conditions: NavConditions = {},
): NavGroup[] {
  return NAV.map((g) => ({
    ...g,
    items: g.items.filter(
      (i) => (!i.anyOf || canAny(i.anyOf)) && (!i.when || conditions[i.when] === true),
    ),
  })).filter((g) => g.items.length);
}
