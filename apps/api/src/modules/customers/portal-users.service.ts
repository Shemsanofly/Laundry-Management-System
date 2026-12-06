/**
 * Customer-portal accounts, managed by staff from the customer's profile. A portal account always
 * belongs to one customer and holds a CUSTOMER-audience role, so it can only reach /portal.
 */
import type {
  PortalUserDto,
  portalUserCreateSchema,
  portalUserUpdateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { recordAudit } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { assertWithinLimit } from '../../lib/plan-limits.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';

const include = { role: { select: { id: true, name: true } } } satisfies Prisma.UserInclude;
type Row = Prisma.UserGetPayload<{ include: typeof include }>;

function toDto(u: Row): PortalUserDto {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    jobTitle: u.jobTitle,
    status: u.status,
    locale: u.locale,
    role: u.role,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

async function loadCustomer(auth: AuthContext, customerId: string) {
  const customer = await auth.db.customer.findFirst({ where: { id: customerId } });
  if (!customer) throw notFound('Customer');
  return customer;
}

async function loadPortalUser(auth: AuthContext, customerId: string, userId: string) {
  const user = await auth.db.user.findFirst({
    where: { id: userId, customerId, deletedAt: null, role: { audience: 'CUSTOMER' } },
    include,
  });
  if (!user) throw notFound('Portal user');
  return user;
}

async function portalRole(auth: AuthContext, roleId?: string) {
  const role = roleId
    ? await auth.db.role.findFirst({ where: { id: roleId, audience: 'CUSTOMER' } })
    : await auth.db.role.findFirst({ where: { key: 'customer', audience: 'CUSTOMER' } });
  if (!role)
    throw badRequest('Choose a customer-portal role', [
      { path: 'roleId', message: 'Choose a customer-portal role' },
    ]);
  return role;
}

async function revokeSessions(auth: AuthContext, userId: string, reason: string) {
  await auth.db.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
  realtime.disconnectUser(userId);
}

export async function listPortalUsers(auth: AuthContext, customerId: string) {
  await loadCustomer(auth, customerId);
  const users = await auth.db.user.findMany({
    where: { customerId, deletedAt: null, role: { audience: 'CUSTOMER' } },
    include,
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
  });
  return users.map(toDto);
}

export async function createPortalUser(
  auth: AuthContext,
  customerId: string,
  input: z.output<typeof portalUserCreateSchema>,
  meta: RequestMeta,
) {
  const customer = await loadCustomer(auth, customerId);
  if (!customer.isActive)
    throw conflict('This customer is inactive', 'CUSTOMER_INACTIVE');
  await assertWithinLimit(auth.tenantId, 'users');
  const role = await portalRole(auth, input.roleId);
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await auth.db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          tenantId: auth.tenantId,
          roleId: role.id,
          customerId,
          email: input.email,
          name: input.name,
          phone: input.phone ?? null,
          jobTitle: input.jobTitle ?? null,
          locale: input.locale,
          passwordHash,
        },
        include,
      });
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'portal_user.created',
        entityType: 'user',
        entityId: created.id,
        changes: { name: created.name, email: created.email, customerId, role: role.name },
        meta,
      });
      return created;
    });
    return toDto(user);
  } catch (err) {
    if (isUniqueViolation(err, 'email'))
      throw conflict('A user with this email already exists in your workspace', 'EMAIL_TAKEN');
    throw err;
  }
}

export async function updatePortalUser(
  auth: AuthContext,
  customerId: string,
  userId: string,
  input: z.output<typeof portalUserUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadPortalUser(auth, customerId, userId);
  if (input.status === 'ACTIVE' && before.status !== 'ACTIVE')
    await assertWithinLimit(auth.tenantId, 'users');
  const role = input.roleId ? await portalRole(auth, input.roleId) : null;
  const data: Prisma.UserUncheckedUpdateInput = {
    ...(input.name ? { name: input.name } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(role ? { roleId: role.id } : {}),
  };
  const user = await auth.db.$transaction(async (tx) => {
    const updated = await tx.user.update({ where: { id: userId }, data, include });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: input.status === 'DISABLED' ? 'portal_user.disabled' : 'portal_user.updated',
      entityType: 'user',
      entityId: userId,
      changes: {
        ...(input.status ? { status: { from: before.status, to: input.status } } : {}),
        ...(role ? { role: { from: before.role.name, to: role.name } } : {}),
        ...(input.name ? { name: input.name } : {}),
      },
      meta,
    });
    return updated;
  });
  if (input.status === 'DISABLED') await revokeSessions(auth, userId, 'user_disabled');
  if (role) realtime.toUser(userId, 'role:changed', { roleId: role.id });
  return toDto(user);
}

export async function resetPortalUserPassword(
  auth: AuthContext,
  customerId: string,
  userId: string,
  password: string,
  meta: RequestMeta,
) {
  await loadPortalUser(auth, customerId, userId);
  const passwordHash = await hashPassword(password);
  await auth.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'portal_user.password_reset',
      entityType: 'user',
      entityId: userId,
      meta,
    });
  });
  await revokeSessions(auth, userId, 'password_reset_by_admin');
}
