import type { userCreateSchema, userUpdateSchema } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { recordAudit, diff } from '../../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { hashPassword } from '../../lib/password.js';
import { effectivePermissions } from '../../lib/permissions.js';
import { assertWithinLimit } from '../../lib/plan-limits.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';
import type { listUsersQuery, UserDto } from './users.schemas.js';

const userInclude = {
  role: { select: { id: true, key: true, name: true, isProtected: true } },
  branches: { select: { branch: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.UserInclude;

type UserRow = Prisma.UserGetPayload<{ include: typeof userInclude }>;

export function toUserDto(u: UserRow): UserDto {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    jobTitle: u.jobTitle,
    status: u.status,
    locale: u.locale,
    role: u.role,
    branches: u.branches.map((b) => b.branch).sort((a, b) => a.name.localeCompare(b.name)),
    twoFactorEnabled: u.twoFactorEnabled,
    isLocked: Boolean(u.lockedUntil && u.lockedUntil > new Date()),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

/** Branch-restricted administrators only manage users who share one of their branches. */
function branchScope(auth: AuthContext): Prisma.UserWhereInput {
  return auth.allBranches ? {} : { branches: { some: { branchId: { in: auth.branchIds } } } };
}

async function loadUser(auth: AuthContext, id: string): Promise<UserRow> {
  const user = await auth.db.user.findFirst({
    // Portal accounts are managed from the customer's profile, never from here.
    where: { id, deletedAt: null, role: { audience: 'STAFF' }, ...branchScope(auth) },
    include: userInclude,
  });
  if (!user) throw notFound('User');
  return user;
}

/**
 * Prevents privilege escalation: a non-owner can only assign roles whose permissions are a subset
 * of their own, and only owners can assign the protected owner role.
 */
async function loadAssignableRole(auth: AuthContext, roleId: string) {
  const role = await auth.db.role.findFirst({
    where: { id: roleId },
    include: { permissions: { select: { permissionKey: true } } },
  });
  if (!role)
    throw badRequest('Role not found', [{ path: 'roleId', message: 'Select a valid role' }]);
  if (role.audience === 'CUSTOMER') {
    throw badRequest('Customer portal users are created from the customer profile', [
      { path: 'roleId', message: 'Choose a staff role' },
    ]);
  }
  if (!auth.roleIsProtected) {
    if (role.isProtected)
      throw forbidden('Only a Business Owner can assign the Business Owner role');
    const granted = effectivePermissions(role);
    for (const p of granted)
      if (!auth.permissions.has(p))
        throw forbidden('You cannot assign a role with permissions you do not hold');
  }
  return role;
}

async function validateBranches(auth: AuthContext, branchIds: string[]): Promise<string[]> {
  const unique = [...new Set(branchIds)];
  if (!auth.allBranches) {
    if (!unique.length)
      throw badRequest('Select at least one branch', [
        { path: 'branchIds', message: 'Select at least one of your branches' },
      ]);
    if (unique.some((b) => !auth.branchIds.includes(b)))
      throw forbidden('You can only assign branches you manage');
  }
  if (!unique.length) return [];
  const found = await auth.db.branch.count({ where: { id: { in: unique } } });
  if (found !== unique.length)
    throw badRequest('Unknown branch', [
      { path: 'branchIds', message: 'One or more branches do not exist' },
    ]);
  return unique;
}

/** Owner accounts can only be changed by owners, and the last active owner cannot be removed. */
async function guardOwnerChange(auth: AuthContext, target: UserRow, losingOwnership: boolean) {
  if (!target.role.isProtected) return;
  if (!auth.roleIsProtected)
    throw forbidden('Only a Business Owner can change another owner account');
  if (!losingOwnership) return;
  const owners = await auth.db.user.count({
    where: { roleId: target.role.id, status: 'ACTIVE', deletedAt: null, id: { not: target.id } },
  });
  if (owners === 0)
    throw conflict('The workspace must keep at least one active Business Owner', 'LAST_OWNER');
}

async function revokeAllSessions(auth: AuthContext, userId: string, reason: string) {
  const sessions = await auth.db.userSession.findMany({
    where: { userId, revokedAt: null },
    select: { id: true },
  });
  await auth.db.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
  realtime.disconnectUser(userId);
  return sessions.length;
}

export async function listUsers(auth: AuthContext, q: z.output<typeof listUsersQuery>) {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    role: { audience: 'STAFF' },
    ...branchScope(auth),
    ...(q.status ? { status: q.status } : {}),
    ...(q.roleId ? { roleId: q.roleId } : {}),
    ...(q.branchId ? { AND: [{ branches: { some: { branchId: q.branchId } } }] } : {}),
    ...(q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: 'insensitive' } },
            { email: { contains: q.search, mode: 'insensitive' } },
            { phone: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.user.findMany({
      where,
      include: userInclude,
      orderBy: [{ [q.sortBy]: q.sortOrder }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.user.count({ where }),
  ]);
  return paginated(rows.map(toUserDto), total, q.page, q.pageSize);
}

export async function getUser(auth: AuthContext, id: string) {
  return toUserDto(await loadUser(auth, id));
}

export async function createUser(
  auth: AuthContext,
  input: z.output<typeof userCreateSchema>,
  meta: RequestMeta,
) {
  await assertWithinLimit(auth.tenantId, 'users');
  const role = await loadAssignableRole(auth, input.roleId);
  const branchIds = await validateBranches(auth, input.branchIds);
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await auth.db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          tenantId: auth.tenantId,
          roleId: role.id,
          email: input.email,
          name: input.name,
          phone: input.phone ?? null,
          jobTitle: input.jobTitle ?? null,
          locale: input.locale ?? 'en',
          passwordHash,
        },
      });
      if (branchIds.length) {
        await tx.userBranch.createMany({
          data: branchIds.map((branchId) => ({
            tenantId: auth.tenantId,
            userId: created.id,
            branchId,
          })),
        });
      }
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'user.created',
        entityType: 'user',
        entityId: created.id,
        changes: { name: created.name, email: created.email, role: role.name, branchIds },
        meta,
      });
      return tx.user.findFirstOrThrow({ where: { id: created.id }, include: userInclude });
    });
    return toUserDto(user);
  } catch (err) {
    if (isUniqueViolation(err, 'email')) {
      throw conflict('A user with this email already exists in your workspace', 'EMAIL_TAKEN');
    }
    throw err;
  }
}

export async function updateUser(
  auth: AuthContext,
  id: string,
  input: z.output<typeof userUpdateSchema>,
  meta: RequestMeta,
) {
  const target = await loadUser(auth, id);
  const isSelf = target.id === auth.userId;
  if (isSelf && input.roleId && input.roleId !== target.role.id)
    throw forbidden('You cannot change your own role');
  if (isSelf && input.status === 'DISABLED') throw forbidden('You cannot disable your own account');

  const newRole =
    input.roleId && input.roleId !== target.role.id
      ? await loadAssignableRole(auth, input.roleId)
      : null;
  const losingOwnership = Boolean(
    (newRole && !newRole.isProtected) ||
    (input.status === 'DISABLED' && target.status === 'ACTIVE'),
  );
  await guardOwnerChange(auth, target, losingOwnership);
  if (input.status === 'ACTIVE' && target.status === 'DISABLED')
    await assertWithinLimit(auth.tenantId, 'users');
  const branchIds =
    input.branchIds !== undefined ? await validateBranches(auth, input.branchIds) : undefined;

  const data: Prisma.UserUncheckedUpdateInput = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle } : {}),
    ...(newRole ? { roleId: newRole.id } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
  };

  const updated = await auth.db.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data });
    if (branchIds !== undefined) {
      await tx.userBranch.deleteMany({ where: { userId: id } });
      if (branchIds.length)
        await tx.userBranch.createMany({
          data: branchIds.map((branchId) => ({ tenantId: auth.tenantId, userId: id, branchId })),
        });
    }
    const changes: Record<string, unknown> = diff(target, input as Partial<UserRow>, [
      'name',
      'phone',
      'jobTitle',
      'status',
    ]);
    if (newRole) changes.role = { from: target.role.name, to: newRole.name };
    if (branchIds !== undefined)
      changes.branchIds = { from: target.branches.map((b) => b.branch.id), to: branchIds };
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action:
        input.status === 'DISABLED' && target.status !== 'DISABLED'
          ? 'user.disabled'
          : 'user.updated',
      entityType: 'user',
      entityId: id,
      changes,
      meta,
    });
    return tx.user.findFirstOrThrow({ where: { id }, include: userInclude });
  });

  if (input.status === 'DISABLED' && target.status !== 'DISABLED')
    await revokeAllSessions(auth, id, 'user_disabled');
  if (newRole) {
    realtime.toUser(id, 'session:changed', { reason: 'role_changed' });
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: [id],
      type: 'account.role_changed',
      title: 'Your role was changed',
      body: `You are now assigned the ${newRole.name} role.`,
      params: { role: newRole.name },
    });
  } else if (branchIds !== undefined) {
    realtime.toUser(id, 'session:changed', { reason: 'branches_changed' });
  }
  return toUserDto(updated);
}

export async function deleteUser(auth: AuthContext, id: string, meta: RequestMeta) {
  const target = await loadUser(auth, id);
  if (target.id === auth.userId) throw forbidden('You cannot delete your own account');
  await guardOwnerChange(auth, target, true);
  await auth.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        status: 'DISABLED',
        deletedAt: new Date(),
        // Frees the email for re-use while keeping the record for history and audit.
        email: `${target.email}#deleted-${Date.now()}`.slice(0, 191),
      },
    });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'user.deleted',
      entityType: 'user',
      entityId: id,
      changes: { name: target.name, email: target.email },
      meta,
    });
  });
  await revokeAllSessions(auth, id, 'user_deleted');
}

export async function adminResetPassword(
  auth: AuthContext,
  id: string,
  password: string,
  meta: RequestMeta,
) {
  const target = await loadUser(auth, id);
  if (target.id === auth.userId)
    throw badRequest('Use "Change password" in your profile to change your own password');
  await guardOwnerChange(auth, target, false);
  const passwordHash = await hashPassword(password);
  await auth.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'user.password_reset_by_admin',
      entityType: 'user',
      entityId: id,
      meta,
    });
  });
  await revokeAllSessions(auth, id, 'password_reset_by_admin');
}

export async function unlockUser(auth: AuthContext, id: string, meta: RequestMeta) {
  const target = await loadUser(auth, id);
  await guardOwnerChange(auth, target, false);
  await auth.db.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { failedLoginCount: 0, lockedUntil: null } });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'user.unlocked',
      entityType: 'user',
      entityId: id,
      meta,
    });
  });
}
