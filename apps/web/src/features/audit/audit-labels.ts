import type { TFunction } from 'i18next';

/** Human-readable audit actions; unknown actions fall back to the raw key. */
export function auditActionLabel(t: TFunction, action: string): string {
  const key = `audit.actions.${action.replace(/\./g, '_')}`;
  const label = t(key);
  return label === key ? action : label;
}

/** Filter groups of the workspace audit log: each is an action prefix (see AUDIT_ACTIONS). */
export const AUDIT_ACTION_FILTERS = [
  'auth.',
  'user.',
  'role.',
  'branch.',
  'tenant.',
  'subscription.',
  'customer.',
  'contract.',
  'price_list.',
  'service.',
  'linen_category.',
  'portal_user.',
  'order.',
  'collection_request.',
  'discrepancy.',
  'complaint.',
  'run.',
  'vehicle.',
  'batch.',
  'inspection.',
  'machine.',
  'maintenance.',
  'inventory.',
  'inventory_item.',
  'supplier.',
  'purchase_order.',
  'quotation.',
  'recurring_invoice.',
  'invoice.',
  'credit_note.',
  'payment.',
  'payment_request.',
  'expense.',
  'utility_reading.',
  'employee.',
  'department.',
  'shift.',
  'attendance.',
  'messaging.',
  'support.',
  'report.',
  'audit_log.',
  'platform.',
] as const;
