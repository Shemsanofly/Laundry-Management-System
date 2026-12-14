import { RESOURCES, type roleCreateSchema, type roleUpdateSchema } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { recordAudit } from '../../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { effectivePermissions, permissionsAllowedForAudience } from '../../lib/permissions.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';

const roleInclude = {
  permissions: { select: { permissionKey: true } },
  _count: { select: { users: { where: { deletedAt: null } } } },
} satisfies Prisma.RoleInclude;
type RoleRow = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

export function toRoleDto(r: RoleRow) {
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    audience: r.audience,
    isSystem: r.isSystem,
    isProtected: r.isProtected,
    permissions: [...effectivePermissions(r)].sort(),
    userCount: r._count.users,
    updatedAt: r.updatedAt.toISOString(),
  };
}

async function loadRole(auth: AuthContext, id: string) {
  const role = await auth.db.role.findFirst({ where: { id }, include: roleInclude });
  if (!role) throw notFound('Role');
  return role;
}

function validatePermissions(
  auth: AuthContext,
  audience: 'STAFF' | 'CUSTOMER',
  keys: readonly string[],
  previous: ReadonlySet<string> = new Set(),
) {
  const { valid, invalid } = permissionsAllowedForAudience(audience, keys);
  if (invalid.length) {
    throw badRequest('Some permissions are not valid for this role type', [
      { path: 'permissions', message: `Not allowed: ${invalid.join(', ')}` },
    ]);
  }
  // Escalation guard: non-owners may only grant (newly) permissions they hold themselves.
  // Customer-portal permissions are not held by staff, so only owners manage customer roles.
  if (!auth.roleIsProtected) {
    const escalating = valid.filter((p) => !previous.has(p) && !auth.permissions.has(p));
    if (escalating.length)
      throw forbidden(`You cannot grant permissions you do not hold: ${escalating.join(', ')}`);
  }
  return valid;
}

export async function listRoles(auth: AuthContext) {
  const roles = await auth.db.role.findMany({
    include: roleInclude,
    orderBy: [{ isProtected: 'desc' }, { isSystem: 'desc' }, { name: 'asc' }],
  });
  return { data: roles.map(toRoleDto) };
}

export async function getRole(auth: AuthContext, id: string) {
  return toRoleDto(await loadRole(auth, id));
}

/**
 * Role names are unique per workspace regardless of letter case. The unique index compares exact
 * text, so this check catches "Driver" against "driver"; the index still guards concurrent writes.
 */
async function assertNameFree(auth: AuthContext, name: string, exceptId?: string) {
  const other = await auth.db.role.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (other) throw conflict('A role with this name already exists', 'ROLE_NAME_TAKEN');
}

export async function createRole(
  auth: AuthContext,
  input: z.output<typeof roleCreateSchema>,
  meta: RequestMeta,
) {
  const permissions = validatePermissions(auth, input.audience, input.permissions);
  await assertNameFree(auth, input.name);
  try {
    const role = await auth.db.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          tenantId: auth.tenantId,
          name: input.name,
          description: input.description ?? null,
          audience: input.audience,
        },
      });
      if (permissions.length) {
        await tx.rolePermission.createMany({
          data: permissions.map((permissionKey) => ({ roleId: created.id, permissionKey })),
        });
      }
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'role.created',
        entityType: 'role',
        entityId: created.id,
        changes: { name: created.name, audience: created.audience, permissions },
        meta,
      });
      return tx.role.findFirstOrThrow({ where: { id: created.id }, include: roleInclude });
    });
    return toRoleDto(role);
  } catch (err) {
    if (isUniqueViolation(err, 'name'))
      throw conflict('A role with this name already exists', 'ROLE_NAME_TAKEN');
    throw err;
  }
}

export async function updateRole(
  auth: AuthContext,
  id: string,
  input: z.output<typeof roleUpdateSchema>,
  meta: RequestMeta,
) {
  const role = await loadRole(auth, id);
  if (role.isProtected)
    throw forbidden('The Business Owner role always has full access and cannot be changed');
  const current = new Set(role.permissions.map((p) => p.permissionKey));
  const next = input.permissions
    ? validatePermissions(auth, role.audience, input.permissions, current)
    : null;
  if (next && !auth.roleIsProtected) {
    // Non-owners may not strip permissions they do not hold themselves (they could not restore them).
    const removing = [...current].filter((p) => !next.includes(p as never));
    const foreign = removing.filter((p) => !auth.permissions.has(p as never));
    if (foreign.length) throw forbidden('You cannot remove permissions you do not hold');
  }
  if (input.name !== undefined) await assertNameFree(auth, input.name, id);

  try {
    const updated = await auth.db.$transaction(async (tx) => {
      await tx.role.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
      });
      const changes: Record<string, unknown> = {};
      if (input.name !== undefined && input.name !== role.name)
        changes.name = { from: role.name, to: input.name };
      if (next) {
        const added = next.filter((p) => !current.has(p));
        const removed = [...current].filter((p) => !next.includes(p as never));
        if (added.length || removed.length) {
          await tx.rolePermission.deleteMany({ where: { roleId: id } });
          if (next.length)
            await tx.rolePermission.createMany({
              data: next.map((permissionKey) => ({ roleId: id, permissionKey })),
            });
          changes.permissions = { added, removed };
        }
      }
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: changes.permissions ? 'role.permissions_changed' : 'role.updated',
        entityType: 'role',
        entityId: id,
        changes,
        meta,
      });
      return tx.role.findFirstOrThrow({ where: { id }, include: roleInclude });
    });
    if (next) realtime.toTenant(auth.tenantId, 'role:changed', { roleId: id });
    return toRoleDto(updated);
  } catch (err) {
    if (isUniqueViolation(err, 'name'))
      throw conflict('A role with this name already exists', 'ROLE_NAME_TAKEN');
    throw err;
  }
}

export async function deleteRole(auth: AuthContext, id: string, meta: RequestMeta) {
  const role = await loadRole(auth, id);
  if (role.isSystem)
    throw forbidden('Default roles cannot be deleted. You can edit their permissions instead.');
  const assigned = await auth.db.user.count({ where: { roleId: id, deletedAt: null } });
  if (assigned > 0)
    throw conflict('Reassign the users of this role before deleting it', 'ROLE_IN_USE');
  if (!auth.roleIsProtected) {
    const foreign = role.permissions.filter((p) => !auth.permissions.has(p.permissionKey as never));
    if (foreign.length)
      throw forbidden('You cannot delete a role with permissions you do not hold');
  }
  await auth.db.$transaction(async (tx) => {
    // Removed (soft-deleted) users keep a role reference for history. They can never sign in, so
    // they are moved to the least-privileged default staff role to release the foreign key.
    const removedUsers = await tx.user.count({ where: { roleId: id, deletedAt: { not: null } } });
    if (removedUsers > 0) {
      const fallback = await tx.role.findMany({
        where: { isSystem: true, isProtected: false, audience: 'STAFF' },
        include: { _count: { select: { permissions: true } } },
      });
      fallback.sort((x, y) => x._count.permissions - y._count.permissions);
      const target = fallback[0];
      if (!target) throw conflict('No fallback role available', 'ROLE_IN_USE');
      await tx.user.updateMany({
        where: { roleId: id, deletedAt: { not: null } },
        data: { roleId: target.id },
      });
    }
    await tx.role.delete({ where: { id } });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'role.deleted',
      entityType: 'role',
      entityId: id,
      changes: { name: role.name },
      meta,
    });
  });
}

export function permissionCatalog() {
  return {
    data: RESOURCES.map((r) => ({ resource: r.key, module: r.module, actions: [...r.actions] })),
  };
}
