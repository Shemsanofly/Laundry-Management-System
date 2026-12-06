import type { branchCreateSchema, branchUpdateSchema } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { diff, recordAudit } from '../../lib/audit.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { assertWithinLimit } from '../../lib/plan-limits.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';

const branchInclude = { _count: { select: { users: true } } } satisfies Prisma.BranchInclude;
type BranchRow = Prisma.BranchGetPayload<{ include: typeof branchInclude }>;

export function toBranchDto(b: BranchRow) {
  return {
    id: b.id,
    code: b.code,
    name: b.name,
    address: b.address,
    city: b.city,
    phone: b.phone,
    email: b.email,
    isActive: b.isActive,
    dailyTargetKg: b.dailyTargetKg === null ? null : b.dailyTargetKg.toFixed(2),
    userCount: b._count.users,
    createdAt: b.createdAt.toISOString(),
  };
}

function visible(auth: AuthContext): Prisma.BranchWhereInput {
  return auth.allBranches ? {} : { id: { in: auth.branchIds } };
}

/** Branch-restricted users cannot create, rename or delete branches. */
function assertUnrestricted(auth: AuthContext) {
  if (!auth.allBranches)
    throw forbidden('Only users with access to all branches can manage branches');
}

async function loadBranch(auth: AuthContext, id: string) {
  const b = await auth.db.branch.findFirst({
    where: { id, ...visible(auth) },
    include: branchInclude,
  });
  if (!b) throw notFound('Branch');
  return b;
}

export async function listBranches(auth: AuthContext, includeInactive: boolean) {
  const rows = await auth.db.branch.findMany({
    where: { ...visible(auth), ...(includeInactive ? {} : { isActive: true }) },
    include: branchInclude,
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });
  return { data: rows.map(toBranchDto) };
}

export async function getBranch(auth: AuthContext, id: string) {
  return toBranchDto(await loadBranch(auth, id));
}

function uniqueCode(err: unknown): never {
  if (isUniqueViolation(err, 'code'))
    throw conflict('Another branch already uses this code', 'BRANCH_CODE_TAKEN');
  throw err;
}

export async function createBranch(
  auth: AuthContext,
  input: z.output<typeof branchCreateSchema>,
  meta: RequestMeta,
) {
  assertUnrestricted(auth);
  await assertWithinLimit(auth.tenantId, 'branches');
  try {
    const branch = await auth.db.$transaction(async (tx) => {
      const b = await tx.branch.create({
        data: {
          tenantId: auth.tenantId,
          code: input.code,
          name: input.name,
          address: input.address ?? null,
          city: input.city ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          isActive: input.isActive,
          dailyTargetKg: input.dailyTargetKg ?? null,
        },
        include: branchInclude,
      });
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'branch.created',
        entityType: 'branch',
        entityId: b.id,
        changes: { code: b.code, name: b.name },
        meta,
      });
      return b;
    });
    return toBranchDto(branch);
  } catch (err) {
    uniqueCode(err);
  }
}

export async function updateBranch(
  auth: AuthContext,
  id: string,
  input: z.output<typeof branchUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadBranch(auth, id);
  if (!auth.allBranches && (input.code !== undefined || input.isActive !== undefined)) {
    throw forbidden('Only users with access to all branches can change branch codes or status');
  }
  try {
    const branch = await auth.db.$transaction(async (tx) => {
      const b = await tx.branch.update({ where: { id }, data: input, include: branchInclude });
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'branch.updated',
        entityType: 'branch',
        entityId: id,
        changes: diff(before, input as Partial<BranchRow>, [
          'code',
          'name',
          'address',
          'city',
          'phone',
          'email',
          'isActive',
          'dailyTargetKg',
        ]),
        meta,
      });
      return b;
    });
    return toBranchDto(branch);
  } catch (err) {
    uniqueCode(err);
  }
}

export async function deleteBranch(auth: AuthContext, id: string, meta: RequestMeta) {
  assertUnrestricted(auth);
  const branch = await loadBranch(auth, id);
  // Deleting a branch would silently widen the access of users restricted to it.
  if (branch._count.users > 0) {
    throw conflict(
      'Users are assigned to this branch. Reassign them or deactivate the branch instead.',
      'BRANCH_IN_USE',
    );
  }
  const remaining = await auth.db.branch.count({ where: { id: { not: id } } });
  if (remaining === 0) throw conflict('A workspace needs at least one branch', 'LAST_BRANCH');
  await auth.db.$transaction(async (tx) => {
    await tx.branch.delete({ where: { id } });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'branch.deleted',
      entityType: 'branch',
      entityId: id,
      changes: { code: branch.code, name: branch.name },
      meta,
    });
  });
}
