import { ALL_PERMISSIONS, PORTAL_PERMISSIONS, type PermissionKey } from './permissions.js';

export const SYSTEM_ROLE_KEYS = [
  'owner',
  'branch_manager',
  'receptionist',
  'production_supervisor',
  'laundry_operator',
  'qc_officer',
  'driver',
  'accountant',
  'customer',
] as const;
export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export type RoleAudience = 'STAFF' | 'CUSTOMER';

export interface DefaultRoleDefinition {
  key: SystemRoleKey;
  name: string;
  description: string;
  audience: RoleAudience;
  /** Protected roles always hold every staff permission and cannot be edited or deleted. */
  isProtected: boolean;
  permissions: readonly PermissionKey[];
}

const STAFF_PERMISSIONS = ALL_PERMISSIONS.filter((p) => !PORTAL_PERMISSIONS.includes(p));

function pick(...keys: PermissionKey[]): PermissionKey[] {
  return keys;
}

function allOf(...resources: string[]): PermissionKey[] {
  return STAFF_PERMISSIONS.filter((p) => resources.some((r) => p.startsWith(`${r}.`)));
}

export const DEFAULT_ROLES: readonly DefaultRoleDefinition[] = [
  {
    key: 'owner',
    name: 'Business Owner',
    description: 'Full access to every module, setting and financial record of the business.',
    audience: 'STAFF',
    isProtected: true,
    permissions: STAFF_PERMISSIONS,
  },
  {
    key: 'branch_manager',
    name: 'Branch Manager',
    description: 'Runs day-to-day operations, staff and customers for assigned branches.',
    audience: 'STAFF',
    isProtected: false,
    permissions: [
      ...allOf(
        'dashboard',
        'reports',
        'customers',
        'contracts',
        'complaints',
        'pricing',
        'orders',
        'linen_tracking',
        'production',
        'machines',
        'quality',
        'logistics',
        'vehicles',
        'inventory',
        'suppliers',
        'purchase_orders',
        'employees',
        'quotations',
      ),
      ...pick(
        'invoices.view',
        'invoices.create',
        'payments.view',
        'payments.create',
        'expenses.view',
      ),
      ...pick('expenses.create', 'users.view', 'users.create', 'users.edit', 'roles.view'),
      ...pick('branches.view', 'settings.view', 'audit_logs.view'),
    ],
  },
  {
    key: 'receptionist',
    name: 'Receptionist',
    description: 'Creates orders, schedules collections and serves walk-in and phone requests.',
    audience: 'STAFF',
    isProtected: false,
    permissions: pick(
      'dashboard.view',
      'customers.view',
      'customers.create',
      'customers.edit',
      'complaints.view',
      'complaints.create',
      'complaints.edit',
      'pricing.view',
      'orders.view',
      'orders.create',
      'orders.edit',
      'linen_tracking.view',
      'linen_tracking.create',
      'logistics.view',
      'logistics.create',
      'logistics.edit',
      'invoices.view',
      'payments.view',
      'payments.create',
    ),
  },
  {
    key: 'production_supervisor',
    name: 'Production Supervisor',
    description: 'Plans batches, assigns machines and operators, and clears bottlenecks.',
    audience: 'STAFF',
    isProtected: false,
    permissions: [
      ...pick('dashboard.view', 'reports.view', 'orders.view', 'orders.edit'),
      ...allOf('production', 'quality'),
      ...pick('linen_tracking.view', 'linen_tracking.create', 'linen_tracking.approve'),
      ...pick('machines.view', 'machines.edit', 'inventory.view', 'inventory.create'),
      ...pick('employees.view'),
    ],
  },
  {
    key: 'laundry_operator',
    name: 'Laundry Operator',
    description: 'Records counts and moves orders and batches through production stages.',
    audience: 'STAFF',
    isProtected: false,
    permissions: pick(
      'orders.view',
      'orders.edit',
      'linen_tracking.view',
      'linen_tracking.create',
      'production.view',
      'production.edit',
      'machines.view',
      // To pick the chemicals they record on a batch (read-only).
      'inventory.view',
    ),
  },
  {
    key: 'qc_officer',
    name: 'Quality Control Officer',
    description: 'Inspects finished linen, records findings and requests rewash.',
    audience: 'STAFF',
    isProtected: false,
    permissions: pick(
      'orders.view',
      'orders.edit',
      'linen_tracking.view',
      'linen_tracking.create',
      'quality.view',
      'quality.create',
      'quality.approve',
      'production.view',
      // To open the machine a load ran on and report a breakdown from its page.
      'machines.view',
      // Quality complaints from customers land with QC.
      'complaints.view',
      'complaints.edit',
    ),
  },
  {
    key: 'driver',
    name: 'Delivery Driver',
    description: 'Sees only assigned collections and deliveries; captures proof of delivery.',
    audience: 'STAFF',
    isProtected: false,
    permissions: pick('logistics.view_assigned', 'linen_tracking.create'),
  },
  {
    key: 'accountant',
    name: 'Accountant',
    description: 'Manages invoices, payments, expenses and financial reports.',
    audience: 'STAFF',
    isProtected: false,
    permissions: [
      ...pick('dashboard.view', 'customers.view', 'contracts.view', 'pricing.view', 'orders.view'),
      ...pick('complaints.view', 'complaints.edit'),
      ...allOf('reports', 'invoices', 'payments', 'expenses', 'quotations'),
      ...pick('suppliers.view', 'purchase_orders.view', 'inventory.view', 'audit_logs.view'),
    ],
  },
  {
    key: 'customer',
    name: 'B2B Customer',
    description: 'Hotel or business client using the customer portal for their own organization.',
    audience: 'CUSTOMER',
    isProtected: false,
    permissions: PORTAL_PERMISSIONS,
  },
];
