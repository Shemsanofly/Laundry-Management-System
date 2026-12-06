import type { AuthContext } from '../middleware/authenticate.js';
import { badRequest, notFound } from './errors.js';
import type { TenantTx } from './tenant-db.js';

/** Where-clause fragment limiting a branch-owned model to the branches the user may see. */
export function branchFilter(auth: AuthContext): { branchId?: { in: string[] } } {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

export function canUseBranch(auth: AuthContext, branchId: string): boolean {
  return auth.allBranches || auth.branchIds.includes(branchId);
}

/**
 * Loads a branch of the caller's tenant that the caller may work in. Branches outside the
 * caller's assignment read as not found, like any other record they cannot see.
 */
export async function requireBranch(
  auth: AuthContext,
  branchId: string,
  opts: { active?: boolean; db?: AuthContext['db'] | TenantTx } = {},
) {
  const db = opts.db ?? auth.db;
  const branch = await db.branch.findFirst({ where: { id: branchId } });
  if (!branch || !canUseBranch(auth, branch.id)) throw notFound('Branch');
  if (opts.active !== false && !branch.isActive) throw badRequest('This branch is inactive');
  return branch;
}
