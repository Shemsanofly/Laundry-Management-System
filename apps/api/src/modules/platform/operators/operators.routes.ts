/**
 * Platform operators, managed by a SUPER_ADMIN. The creating admin sets the initial password; the
 * new operator sets up two-step verification at their first sign-in. An operator cannot disable,
 * demote or reset themselves here, and at least one active SUPER_ADMIN always remains.
 */
import {
  operatorActionSchema,
  operatorCreateRequestSchema,
  operatorRoleChangeSchema,
  type PlatformOperatorRow,
  type PlatformRole,
  type AuditAction,
} from '@linenflow/shared';
import type { PlatformUser, Prisma } from '@prisma/client';
import { AppError, conflict, notFound } from '../../../lib/errors.js';
import { hashPassword } from '../../../lib/password.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { isUniqueViolation, prisma } from '../../../lib/prisma.js';
import { requestMeta, type RequestMeta } from '../../../lib/request-meta.js';
import { iso, operatorAudit, platformIdParams } from '../common.js';
import type { PlatformAuthContext } from '../platform-principal.js';

type Tx = Prisma.TransactionClient;

function operatorRow(u: PlatformUser, now = new Date()): PlatformOperatorRow {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    twoFactorEnabled: u.twoFactorEnabled,
    locked: Boolean(u.lockedUntil && u.lockedUntil > now),
    lastLoginAt: iso(u.lastLoginAt),
    createdAt: u.createdAt.toISOString(),
  };
}

const notYourself = () =>
  new AppError(
    409,
    'OPERATOR_SELF_CHANGE',
    'You cannot change your own role or access. Ask another super admin.',
  );
const lastSuperAdmin = () =>
  new AppError(409, 'LAST_SUPER_ADMIN', 'At least one active super admin must remain');

async function revokeSessions(tx: Tx, platformUserId: string, reason: string) {
  await tx.platformSession.updateMany({
    where: { platformUserId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
}

/**
 * Throws LAST_SUPER_ADMIN unless an active SUPER_ADMIN other than `targetId` exists. Locks the
 * active super admins until the transaction ends, so two concurrent changes cannot both pass.
 */
export async function assertAnotherSuperAdmin(tx: Tx, targetId: string) {
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "PlatformUser" WHERE role = 'SUPER_ADMIN' AND "isActive" = true
    ORDER BY id FOR UPDATE`;
  if (!admins.some((a) => a.id !== targetId)) throw lastSuperAdmin();
}

/**
 * Runs `change` on another operator inside a transaction. When the change would take an active
 * SUPER_ADMIN away (`removesSuperAdmin`), the active super admins are locked first and at least
 * one other must remain, so two concurrent changes cannot both remove the last ones.
 */
async function changeOperator(
  operator: PlatformAuthContext,
  targetId: string,
  meta: RequestMeta,
  action: AuditAction,
  reason: string,
  change: (tx: Tx, target: PlatformUser) => Promise<Record<string, unknown> | null>,
  removesSuperAdmin: (target: PlatformUser) => boolean = () => false,
) {
  if (targetId === operator.platformUserId) throw notYourself();
  const updated = await prisma.$transaction(async (tx) => {
    const target = await tx.platformUser.findUnique({ where: { id: targetId } });
    if (!target) throw notFound('Operator');
    if (removesSuperAdmin(target)) await assertAnotherSuperAdmin(tx, target.id);
    const changes = await change(tx, target);
    await operatorAudit(tx, operator, meta, action, {
      entityType: 'platform_user',
      entityId: target.id,
      changes: { email: target.email, ...changes, reason },
    });
    return tx.platformUser.findUniqueOrThrow({ where: { id: target.id } });
  });
  return operatorRow(updated);
}

const isActiveSuperAdmin = (u: PlatformUser) => u.role === 'SUPER_ADMIN' && u.isActive;

export const platformOperatorsRouter = new PlatformRouter('/operators', 'Operators')
  .route({
    method: 'get',
    path: '/',
    summary: 'Platform operators',
    permission: 'operators.manage',
    handler: async () => {
      const users = await prisma.platformUser.findMany({ orderBy: [{ name: 'asc' }] });
      const now = new Date();
      return { data: users.map((u) => operatorRow(u, now)) };
    },
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create an operator (two-step verification is set up at their first sign-in)',
    permission: 'operators.manage',
    body: operatorCreateRequestSchema,
    status: 201,
    handler: async ({ req, operator, body }) => {
      const passwordHash = await hashPassword(body.password);
      try {
        const created = await prisma.$transaction(async (tx) => {
          const u = await tx.platformUser.create({
            data: { name: body.name, email: body.email, role: body.role, passwordHash },
          });
          await operatorAudit(tx, operator, requestMeta(req), 'platform.operator.created', {
            entityType: 'platform_user',
            entityId: u.id,
            changes: { name: u.name, email: u.email, role: u.role, reason: body.reason },
          });
          return u;
        });
        return operatorRow(created);
      } catch (err) {
        if (isUniqueViolation(err, 'email'))
          throw conflict('An operator with this email already exists', 'EMAIL_TAKEN');
        throw err;
      }
    },
  })
  .route({
    method: 'patch',
    path: '/:id/role',
    summary: "Change an operator's role",
    permission: 'operators.manage',
    params: platformIdParams,
    body: operatorRoleChangeSchema,
    handler: ({ req, operator, params, body }) =>
      changeOperator(
        operator,
        params.id,
        requestMeta(req),
        'platform.operator.role_changed',
        body.reason,
        async (tx, target) => {
          if (target.role === body.role) return null;
          await tx.platformUser.update({ where: { id: target.id }, data: { role: body.role } });
          return { role: { from: target.role, to: body.role as PlatformRole } };
        },
        (target) => isActiveSuperAdmin(target) && body.role !== 'SUPER_ADMIN',
      ),
  })
  .route({
    method: 'post',
    path: '/:id/disable',
    summary: 'Disable an operator (signs them out everywhere)',
    permission: 'operators.manage',
    params: platformIdParams,
    body: operatorActionSchema,
    handler: ({ req, operator, params, body }) =>
      changeOperator(
        operator,
        params.id,
        requestMeta(req),
        'platform.operator.disabled',
        body.reason,
        async (tx, target) => {
          await tx.platformUser.update({ where: { id: target.id }, data: { isActive: false } });
          await revokeSessions(tx, target.id, 'operator_disabled');
          return { isActive: { from: target.isActive, to: false } };
        },
        isActiveSuperAdmin,
      ),
  })
  .route({
    method: 'post',
    path: '/:id/enable',
    summary: 'Enable a disabled operator',
    permission: 'operators.manage',
    params: platformIdParams,
    body: operatorActionSchema,
    handler: ({ req, operator, params, body }) =>
      changeOperator(
        operator,
        params.id,
        requestMeta(req),
        'platform.operator.enabled',
        body.reason,
        async (tx, target) => {
          await tx.platformUser.update({
            where: { id: target.id },
            data: { isActive: true, failedLoginCount: 0, lockedUntil: null },
          });
          return { isActive: { from: target.isActive, to: true } };
        },
      ),
  })
  .route({
    method: 'post',
    path: '/:id/reset-2fa',
    summary: 'Reset two-step verification (set up again at the next sign-in; signs them out)',
    permission: 'operators.manage',
    params: platformIdParams,
    body: operatorActionSchema,
    handler: ({ req, operator, params, body }) =>
      changeOperator(
        operator,
        params.id,
        requestMeta(req),
        'platform.operator.2fa_reset',
        body.reason,
        async (tx, target) => {
          await tx.platformUser.update({
            where: { id: target.id },
            data: {
              twoFactorEnabled: false,
              twoFactorSecretEnc: null,
              twoFactorLastUsedStep: null,
            },
          });
          await revokeSessions(tx, target.id, '2fa_reset');
          return { twoFactorEnabled: { from: target.twoFactorEnabled, to: false } };
        },
      ),
  })
  .route({
    method: 'post',
    path: '/:id/unlock',
    summary: 'Unlock an operator locked after failed sign-ins',
    permission: 'operators.manage',
    params: platformIdParams,
    body: operatorActionSchema,
    handler: ({ req, operator, params, body }) =>
      changeOperator(
        operator,
        params.id,
        requestMeta(req),
        'platform.operator.unlocked',
        body.reason,
        async (tx, target) => {
          await tx.platformUser.update({
            where: { id: target.id },
            data: { lockedUntil: null, failedLoginCount: 0 },
          });
          return { lockedUntil: { from: iso(target.lockedUntil), to: null } };
        },
      ),
  });
