import {
  ALL_PERMISSIONS,
  PORTAL_PERMISSIONS,
  isPermissionKey,
  type PermissionKey,
} from '@linenflow/shared';

const STAFF = ALL_PERMISSIONS.filter((p) => !PORTAL_PERMISSIONS.includes(p));
const PORTAL = new Set<string>(PORTAL_PERMISSIONS);

export interface RoleForPermissions {
  audience: 'STAFF' | 'CUSTOMER';
  isProtected: boolean;
  permissions: { permissionKey: string }[];
}

/**
 * Resolves the permissions a role actually grants:
 *  - protected (owner) roles always hold every staff permission, including ones added later;
 *  - staff roles never grant portal permissions and customer roles only grant portal permissions;
 *  - unknown keys (e.g. removed from the catalog) are ignored.
 */
export function effectivePermissions(role: RoleForPermissions): Set<PermissionKey> {
  if (role.audience === 'STAFF' && role.isProtected) return new Set(STAFF);
  const keys = role.permissions
    .map((p) => p.permissionKey)
    .filter(isPermissionKey)
    .filter((p) => (role.audience === 'CUSTOMER' ? PORTAL.has(p) : !PORTAL.has(p)));
  return new Set(keys);
}

export function permissionsAllowedForAudience(
  audience: 'STAFF' | 'CUSTOMER',
  keys: readonly string[],
): { valid: PermissionKey[]; invalid: string[] } {
  const valid: PermissionKey[] = [];
  const invalid: string[] = [];
  for (const k of new Set(keys)) {
    if (isPermissionKey(k) && (audience === 'CUSTOMER') === PORTAL.has(k)) valid.push(k);
    else invalid.push(k);
  }
  return { valid, invalid };
}
