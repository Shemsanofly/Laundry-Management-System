import {
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformPermission,
  type PlatformRole,
} from '@linenflow/shared';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { unauthorized } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { verifyPlatformAccessToken } from '../../lib/tokens.js';

/** A signed-in platform operator. Never carries a tenant: operators act across workspaces. */
export interface PlatformAuthContext {
  platformUserId: string;
  sessionId: string;
  name: string;
  email: string;
  role: PlatformRole;
  permissions: ReadonlySet<PlatformPermission>;
}

/** Only refresh `lastUsedAt` once a minute, so a busy console is not one write per request. */
const TOUCH_INTERVAL_MS = 60_000;

function bearerToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

export async function revokePlatformSession(sessionId: string, reason: string) {
  await prisma.platformSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
}

/**
 * Resolves the operator for an access token. Re-reads the session and the operator on every
 * request, so a revoked session, a disabled operator or a role change applies at once; enforces
 * the idle timeout, so an unattended console stops working after PLATFORM_IDLE_MINUTES.
 */
export async function resolvePlatformPrincipal(token: string): Promise<PlatformAuthContext> {
  const claims = verifyPlatformAccessToken(token);
  if (!claims) throw unauthorized('Invalid or expired access token', 'TOKEN_INVALID');
  const session = await prisma.platformSession.findUnique({
    where: { id: claims.sid },
    include: {
      platformUser: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          twoFactorEnabled: true,
        },
      },
    },
  });
  const now = Date.now();
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() <= now ||
    session.platformUserId !== claims.sub
  ) {
    throw unauthorized('Session is no longer valid', 'SESSION_INVALID');
  }
  const user = session.platformUser;
  if (!user.isActive || !user.twoFactorEnabled) {
    await revokePlatformSession(session.id, 'operator_disabled');
    throw unauthorized('Account is disabled', 'ACCOUNT_DISABLED');
  }
  const idleMs = now - session.lastUsedAt.getTime();
  if (idleMs > env.PLATFORM_IDLE_MINUTES * 60_000) {
    await revokePlatformSession(session.id, 'idle_timeout');
    throw unauthorized('You were signed out after a period of inactivity.', 'SESSION_IDLE_TIMEOUT');
  }
  if (idleMs > TOUCH_INTERVAL_MS) {
    await prisma.platformSession.update({
      where: { id: session.id },
      data: { lastUsedAt: new Date(now) },
    });
  }
  return {
    platformUserId: user.id,
    sessionId: session.id,
    name: user.name,
    email: user.email,
    role: user.role,
    permissions: new Set(PLATFORM_ROLE_PERMISSIONS[user.role]),
  };
}

export async function authenticatePlatform(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (!token) throw unauthorized();
  req.platform = await resolvePlatformPrincipal(token);
  next();
}
