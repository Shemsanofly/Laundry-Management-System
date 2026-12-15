/**
 * Permission catalog shared by the API (enforcement) and the web app (UI hints only).
 *
 * A permission key is `${resource}.${action}`. The API is the only place where permissions are
 * enforced; the UI uses the same catalog to hide controls the user cannot use.
 */

export const PERMISSION_ACTIONS = [
  'view',
  'view_assigned',
  'create',
  'edit',
  'approve',
  'export',
  'delete',
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export interface ResourceDefinition {
  /** Stable key used in permission strings. Never rename once shipped. */
  readonly key: string;
  /** Grouping shown in the role editor. */
  readonly module: PermissionModule;
  readonly actions: readonly PermissionAction[];
}

export const PERMISSION_MODULES = [
  'overview',
  'customers',
  'operations',
  'logistics',
  'inventory',
  'finance',
  'people',
  'administration',
  'portal',
] as const;
export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export const RESOURCES = [
  { key: 'dashboard', module: 'overview', actions: ['view'] },
  { key: 'reports', module: 'overview', actions: ['view', 'export'] },

  {
    key: 'customers',
    module: 'customers',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'contracts',
    module: 'customers',
    actions: ['view', 'create', 'edit', 'approve', 'delete'],
  },
  /** Customer complaints. `approve` resolves and closes them. */
  { key: 'complaints', module: 'customers', actions: ['view', 'create', 'edit', 'approve'] },
  { key: 'pricing', module: 'customers', actions: ['view', 'create', 'edit', 'delete'] },

  {
    key: 'orders',
    module: 'operations',
    actions: ['view', 'create', 'edit', 'approve', 'export', 'delete'],
  },
  { key: 'linen_tracking', module: 'operations', actions: ['view', 'create', 'approve', 'export'] },
  { key: 'production', module: 'operations', actions: ['view', 'create', 'edit', 'approve'] },
  { key: 'machines', module: 'operations', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'quality', module: 'operations', actions: ['view', 'create', 'approve'] },

  {
    key: 'logistics',
    module: 'logistics',
    actions: ['view', 'view_assigned', 'create', 'edit', 'approve'],
  },
  { key: 'vehicles', module: 'logistics', actions: ['view', 'create', 'edit', 'delete'] },

  {
    key: 'inventory',
    module: 'inventory',
    actions: ['view', 'create', 'edit', 'approve', 'export', 'delete'],
  },
  { key: 'suppliers', module: 'inventory', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'purchase_orders', module: 'inventory', actions: ['view', 'create', 'edit', 'approve'] },

  {
    key: 'invoices',
    module: 'finance',
    actions: ['view', 'create', 'edit', 'approve', 'export', 'delete'],
  },
  { key: 'payments', module: 'finance', actions: ['view', 'create', 'approve', 'export'] },
  /**
   * Quotations. `approve`: send a draft (it gets its number), record the customer's answer,
   * cancel, and turn an accepted quotation into a price list (which also needs `pricing.create`).
   */
  {
    key: 'quotations',
    module: 'finance',
    actions: ['view', 'create', 'edit', 'approve', 'export', 'delete'],
  },
  { key: 'expenses', module: 'finance', actions: ['view', 'create', 'edit', 'approve', 'delete'] },

  { key: 'employees', module: 'people', actions: ['view', 'create', 'edit', 'delete'] },

  { key: 'users', module: 'administration', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'roles', module: 'administration', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'branches', module: 'administration', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'settings', module: 'administration', actions: ['view', 'edit'] },
  { key: 'audit_logs', module: 'administration', actions: ['view', 'export'] },

  /**
   * Customer portal. `view`: orders, linen counts, deliveries, issues, agreements and reports of
   * the user's own organisation. `create`: request collections and raise complaints. `approve`:
   * confirm or dispute deliveries.
   */
  { key: 'portal', module: 'portal', actions: ['view', 'create', 'approve'] },
  /** Customer portal: invoices, balances and statements of the user's own organisation. */
  { key: 'portal_billing', module: 'portal', actions: ['view'] },
] as const satisfies readonly ResourceDefinition[];

type ResourceList = typeof RESOURCES;
type ResourceEntry = ResourceList[number];

/** Union of every valid permission key, e.g. `"orders.view" | "orders.create" | …`. */
export type PermissionKey = {
  [R in ResourceEntry as R['key']]: `${R['key']}.${R['actions'][number]}`;
}[ResourceEntry['key']];

export const ALL_PERMISSIONS: readonly PermissionKey[] = RESOURCES.flatMap((r) =>
  r.actions.map((a) => `${r.key}.${a}` as PermissionKey),
);

const PERMISSION_SET: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

export function isPermissionKey(value: string): value is PermissionKey {
  return PERMISSION_SET.has(value);
}

export function parsePermission(key: PermissionKey): {
  resource: string;
  action: PermissionAction;
} {
  const idx = key.lastIndexOf('.');
  return {
    resource: key.slice(0, idx),
    action: key.slice(idx + 1) as PermissionAction,
  };
}

/**
 * Permissions that are only meaningful for staff of the laundry. A portal (customer) role may not
 * hold them, and staff roles may not hold `portal.*` permissions. Enforced by the API.
 */
const PORTAL_RESOURCES: ReadonlySet<string> = new Set(
  RESOURCES.filter((r) => r.module === 'portal').map((r) => r.key),
);
export const PORTAL_PERMISSIONS: readonly PermissionKey[] = ALL_PERMISSIONS.filter((p) =>
  PORTAL_RESOURCES.has(parsePermission(p).resource),
);
