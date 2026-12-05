import type { TFunction } from 'i18next';

/** Human-readable audit actions; unknown actions fall back to the raw key. */
export function auditActionLabel(t: TFunction, action: string): string {
  const key = `audit.actions.${action.replace(/\./g, '_')}`;
  const label = t(key);
  return label === key ? action : label;
}

export const AUDIT_ACTION_FILTERS = [
  'auth.',
  'user.',
  'role.',
  'branch.',
  'tenant.',
  'audit_log.',
] as const;
