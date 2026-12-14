import type { FeatureSet, PermissionKey, SubscriptionAccess } from '@linenflow/shared';
import type { NextFunction, Request, Response } from 'express';
import { computeEntitlements, entitlementSelect } from '../lib/entitlements.js';
import { AppError, forbidden, unauthorized } from '../lib/errors.js';
import { effectivePermissions } from '../lib/permissions.js';
import { prisma } from '../lib/prisma.js';
import { tenantDb, type TenantDb } from '../lib/tenant-db.js';
import { verifyAccessToken } from '../lib/tokens.js';

export interface AuthContext {
  userId: string;
  tenantId: string;
  sessionId: string;
  roleId: string;
  roleKey: string | null;
  roleIsProtected: boolean;
  audience: 'STAFF' | 'CUSTOMER';
  /**
   * The customer organisation of a portal (CUSTOMER audience) account; null for staff. Portal
   * services filter every query by it, and it only ever comes from the user record.
   */
  customerId: string | null;
  permissions: Set<PermissionKey>;
  /** Branch ids the user is restricted to. Empty + allBranches=true means unrestricted. */
  branchIds: string[];
  allBranches: boolean;
  /** Plan features of the workspace, after per-workspace overrides. */
  features: FeatureSet;
  /** `inactive`: the workspace is read-only (see ApiRouter `allowWhenInactive`). */
  subscriptionAccess: SubscriptionAccess;
  db: TenantDb;
}

export const PORTAL_NOT_IN_PLAN = () =>
  new AppError(
    403,
    'PORTAL_NOT_AVAILABLE',
    'The customer portal is not available for this laundry. Contact the laundry directly.',
  );

function bearerToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

/**
 * Resolves the principal for an access token. Re-reads the session, user, role and tenant on every
 * request so that revoked sessions, disabled users, role changes and suspended tenants take
 * effect immediately rather than when the access token expires.
 */
export async function resolvePrincipal(token: string): Promise<AuthContext> {
  const claims = verifyAccessToken(token);
  if (!claims) throw unauthorized('Invalid or expired access token', 'TOKEN_INVALID');

  const session = await prisma.userSession.findUnique({
    where: { id: claims.sid },
    select: {
      userId: true,
      tenantId: true,
      revokedAt: true,
      expiresAt: true,
      tenant: { select: { status: true, ...entitlementSelect } },
      user: {
        select: {
          status: true,
          deletedAt: true,
          roleId: true,
          customerId: true,
          role: {
            select: {
              key: true,
              audience: true,
              isProtected: true,
              permissions: { select: { permissionKey: true } },
            },
          },
          branches: { select: { branchId: true } },
        },
      },
    },
  });

  if (
    !session ||
    session.revokedAt ||
    session.expiresAt < new Date() ||
    session.userId !== claims.sub ||
    session.tenantId !== claims.tid
  ) {
    throw unauthorized('Session is no longer valid', 'SESSION_INVALID');
  }
  const { user } = session;
  if (user.status !== 'ACTIVE' || user.deletedAt) {
    throw unauthorized('Account is disabled', 'ACCOUNT_DISABLED');
  }
  if (session.tenant.status === 'SUSPENDED' || session.tenant.status === 'CANCELLED') {
    throw new AppError(403, 'TENANT_SUSPENDED', 'This workspace is not active. Contact support.');
  }

  // A portal account must belong to a customer, and a staff account must not.
  if ((user.role.audience === 'CUSTOMER') !== !!user.customerId) {
    throw unauthorized('Account is not set up correctly', 'ACCOUNT_DISABLED');
  }

  const ent = computeEntitlements(session.tenant);
  if (user.role.audience === 'CUSTOMER' && !ent.features.customerPortal) throw PORTAL_NOT_IN_PLAN();

  const branchIds = user.branches.map((b) => b.branchId);
  return {
    userId: claims.sub,
    tenantId: claims.tid,
    sessionId: claims.sid,
    roleId: user.roleId,
    roleKey: user.role.key,
    roleIsProtected: user.role.isProtected,
    audience: user.role.audience,
    customerId: user.role.audience === 'CUSTOMER' ? user.customerId : null,
    permissions: effectivePermissions(user.role),
    branchIds,
    allBranches: branchIds.length === 0,
    features: ent.features,
    subscriptionAccess: ent.access,
    db: tenantDb(claims.tid),
  };
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (!token) throw unauthorized();
  req.auth = await resolvePrincipal(token);
  next();
}

export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export function hasPermission(auth: AuthContext, permission: PermissionKey): boolean {
  return auth.permissions.has(permission);
}

export function assertPermission(auth: AuthContext, ...permissions: PermissionKey[]): void {
  if (!permissions.every((p) => auth.permissions.has(p))) throw forbidden();
}

export function assertAnyPermission(auth: AuthContext, permissions: PermissionKey[]): void {
  if (!permissions.some((p) => auth.permissions.has(p))) throw forbidden();
}
