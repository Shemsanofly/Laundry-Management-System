import {
  PLATFORM_ROLE_PERMISSIONS,
  type ChangePasswordInput,
  type PlatformLoginResponse,
  type PlatformOperator,
  type PlatformSessionResponse,
  type AuditAction,
  type AuditEntityType,
} from '@linenflow/shared';
import type { PlatformUser } from '@prisma/client';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { env } from '../../../config/env.js';
import { recordAudit } from '../../../lib/audit.js';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../../../lib/crypto.js';
import { AppError, unauthorized } from '../../../lib/errors.js';
import { logger } from '../../../lib/logger.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../../lib/password.js';
import { prisma } from '../../../lib/prisma.js';
import type { RequestMeta } from '../../../lib/request-meta.js';
import {
  signPlatformAccessToken,
  signPlatformChallenge,
  verifyPlatformChallenge,
} from '../../../lib/tokens.js';
import { revokePlatformSession } from '../platform-principal.js';

/** Window in which a just-rotated refresh token may be presented again (lost network response). */
const REFRESH_REUSE_GRACE_MS = 30_000;

export interface IssuedPlatformSession extends PlatformSessionResponse {
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect');
const challengeExpired = () =>
  unauthorized('Your sign-in attempt expired. Please sign in again.', 'CHALLENGE_EXPIRED');
const sessionExpired = () =>
  unauthorized('Session expired. Please sign in again.', 'SESSION_INVALID');

export function operatorDto(
  u: Pick<PlatformUser, 'id' | 'name' | 'email' | 'role' | 'twoFactorEnabled'>,
): PlatformOperator {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    twoFactorEnabled: u.twoFactorEnabled,
  };
}

function audit(
  platformUserId: string | null,
  action: AuditAction,
  meta: RequestMeta,
  changes?: Record<string, unknown>,
  entity: { type: AuditEntityType; id: string } | null = platformUserId
    ? { type: 'platform_user', id: platformUserId }
    : null,
) {
  return recordAudit(prisma, {
    tenantId: null,
    actor: platformUserId ? { type: 'PLATFORM_USER', platformUserId } : { type: 'SYSTEM' },
    action,
    entityType: entity?.type,
    entityId: entity?.id,
    changes: changes ?? null,
    meta,
  });
}

function assertNotLocked(lockedUntil: Date | null) {
  if (lockedUntil && lockedUntil > new Date()) {
    throw new AppError(
      423,
      'ACCOUNT_LOCKED',
      'This account is temporarily locked after too many failed attempts. Try again later.',
    );
  }
}

function assertActive(user: { isActive: boolean }) {
  if (!user.isActive) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
}

async function registerFailedAttempt(userId: string, meta: RequestMeta, reason: string) {
  const user = await prisma.platformUser.update({
    where: { id: userId },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  });
  await audit(userId, 'platform.auth.login_failed', meta, {
    reason,
    attempt: user.failedLoginCount,
  });
  if (user.failedLoginCount >= env.LOGIN_MAX_ATTEMPTS) {
    const lockedUntil = new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60_000);
    await prisma.platformUser.update({
      where: { id: userId },
      data: { lockedUntil, failedLoginCount: 0 },
    });
    await audit(
      null,
      'platform.auth.account_locked',
      meta,
      {
        lockedUntil: lockedUntil.toISOString(),
      },
      { type: 'platform_user', id: userId },
    );
    logger.warn({ platformUserId: userId }, 'platform operator locked after failed sign-ins');
  }
}

/** Verifies a TOTP code and rejects replays of an already-used time step. */
async function consumeTotp(
  user: { id: string; twoFactorSecretEnc: string | null; twoFactorLastUsedStep: number | null },
  code: string,
): Promise<boolean> {
  if (!user.twoFactorSecretEnc) return false;
  const secret = decryptSecret(user.twoFactorSecretEnc);
  const delta = authenticator.checkDelta(code, secret);
  if (delta === null) return false;
  const step = Math.floor(Date.now() / 1000 / 30) + delta;
  if (user.twoFactorLastUsedStep !== null && step <= user.twoFactorLastUsedStep) return false;
  const { count } = await prisma.platformUser.updateMany({
    where: {
      id: user.id,
      OR: [{ twoFactorLastUsedStep: null }, { twoFactorLastUsedStep: { lt: step } }],
    },
    data: { twoFactorLastUsedStep: step },
  });
  return count === 1;
}

function sessionResponse(
  user: PlatformUser,
  sessionId: string,
): Omit<IssuedPlatformSession, 'refreshToken' | 'refreshTokenExpiresAt'> {
  const access = signPlatformAccessToken({ sub: user.id, sid: sessionId });
  return {
    operator: operatorDto(user),
    permissions: [...PLATFORM_ROLE_PERMISSIONS[user.role]],
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
  };
}

async function createSession(
  user: PlatformUser,
  meta: RequestMeta,
  method: string,
): Promise<IssuedPlatformSession> {
  const refreshToken = randomToken(32);
  const expiresAt = new Date(Date.now() + env.PLATFORM_SESSION_HOURS * 3600_000);
  const session = await prisma.$transaction(async (tx) => {
    const s = await tx.platformSession.create({
      data: {
        platformUserId: user.id,
        refreshTokenHash: sha256(refreshToken),
        ip: meta.ip,
        userAgent: meta.userAgent,
        expiresAt,
      },
    });
    await tx.platformUser.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    await recordAudit(tx, {
      tenantId: null,
      actor: { type: 'PLATFORM_USER', platformUserId: user.id },
      action: 'platform.auth.login',
      entityType: 'platform_session',
      entityId: s.id,
      changes: { method },
      meta,
    });
    return s;
  });
  return { ...sessionResponse(user, session.id), refreshToken, refreshTokenExpiresAt: expiresAt };
}

/**
 * Password step. Two-step verification is mandatory for operators: the answer is always a
 * challenge, either for a code (`codeRequired`) or, on the first sign-in, for setting up an
 * authenticator app (`setupRequired`, with a fresh secret).
 */
export async function login(
  email: string,
  password: string,
  meta: RequestMeta,
): Promise<PlatformLoginResponse> {
  const user = await prisma.platformUser.findUnique({ where: { email } });
  if (!user) {
    await verifyAgainstDummy(password);
    throw invalidCredentials();
  }
  const passwordOk = await verifyPassword(user.passwordHash, password);
  // A locked account answers like an unknown one unless the password is right, so the lock
  // does not reveal which email addresses belong to operators.
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    if (!passwordOk) throw invalidCredentials();
    assertNotLocked(user.lockedUntil);
  }
  if (!passwordOk) {
    await registerFailedAttempt(user.id, meta, 'bad_password');
    throw invalidCredentials();
  }
  assertActive(user);

  if (user.twoFactorEnabled) {
    return {
      step: 'codeRequired',
      challengeToken: signPlatformChallenge(user.id, 'login', user.passwordChangedAt),
    };
  }
  // First sign-in (or after a reset of two-step verification): a new secret each time, so an
  // abandoned setup can never be completed with an old QR code.
  const secret = authenticator.generateSecret(20);
  await prisma.platformUser.update({
    where: { id: user.id },
    data: { twoFactorSecretEnc: encryptSecret(secret), twoFactorLastUsedStep: null },
  });
  const otpauthUrl = authenticator.keyuri(user.email, 'LinenFlow Platform', secret);
  return {
    step: 'setupRequired',
    challengeToken: signPlatformChallenge(user.id, 'setup', user.passwordChangedAt),
    otpauthUrl,
    qrCodeDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }),
    secret,
  };
}

/** Code step: completes sign-in, and on the first sign-in also turns two-step verification on. */
export async function verify(
  challengeToken: string,
  code: string,
  meta: RequestMeta,
): Promise<IssuedPlatformSession> {
  const challenge = verifyPlatformChallenge(challengeToken);
  if (!challenge) throw challengeExpired();
  const user = await prisma.platformUser.findUnique({ where: { id: challenge.platformUserId } });
  if (
    !user ||
    user.passwordChangedAt.getTime() !== challenge.passwordChangedAt ||
    user.twoFactorEnabled !== (challenge.purpose === 'login')
  ) {
    throw challengeExpired();
  }
  assertNotLocked(user.lockedUntil);
  assertActive(user);
  if (!(await consumeTotp(user, code))) {
    await registerFailedAttempt(user.id, meta, 'bad_totp');
    throw new AppError(
      401,
      'INVALID_CODE',
      'The verification code is incorrect or was already used',
    );
  }
  if (challenge.purpose === 'setup') {
    const enrolled = await prisma.platformUser.update({
      where: { id: user.id },
      data: { twoFactorEnabled: true },
    });
    await audit(user.id, 'platform.auth.2fa_enabled', meta);
    return createSession(enrolled, meta, 'password+totp_setup');
  }
  return createSession(user, meta, 'password+totp');
}

export async function refresh(rawToken: string, meta: RequestMeta): Promise<IssuedPlatformSession> {
  const hash = sha256(rawToken);
  const session = await prisma.platformSession.findFirst({
    where: { OR: [{ refreshTokenHash: hash }, { previousTokenHash: hash }] },
    include: { platformUser: true },
  });
  if (!session) throw sessionExpired();
  const now = new Date();

  if (session.previousTokenHash === hash) {
    const withinGrace =
      session.rotatedAt && now.getTime() - session.rotatedAt.getTime() < REFRESH_REUSE_GRACE_MS;
    if (!withinGrace) {
      // An old token was replayed after rotation: assume it was stolen and end the session.
      await revokePlatformSession(session.id, 'token_reuse');
      await audit(
        null,
        'platform.auth.refresh_token_reuse',
        meta,
        {
          platformUserId: session.platformUserId,
        },
        { type: 'platform_session', id: session.id },
      );
      throw sessionExpired();
    }
  }
  if (session.revokedAt || session.expiresAt <= now) throw sessionExpired();
  if (now.getTime() - session.lastUsedAt.getTime() > env.PLATFORM_IDLE_MINUTES * 60_000) {
    await revokePlatformSession(session.id, 'idle_timeout');
    throw unauthorized('You were signed out after a period of inactivity.', 'SESSION_IDLE_TIMEOUT');
  }
  const user = session.platformUser;
  if (!user.isActive || !user.twoFactorEnabled) {
    await revokePlatformSession(session.id, 'operator_disabled');
    throw unauthorized('Account is disabled', 'ACCOUNT_DISABLED');
  }

  const next = randomToken(32);
  // Conditional update: of two concurrent refreshes with the same token only one wins.
  const { count } = await prisma.platformSession.updateMany({
    where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
    data: {
      refreshTokenHash: sha256(next),
      // Inside the grace window the token that was presented stays the "previous" one.
      previousTokenHash: session.previousTokenHash === hash ? hash : session.refreshTokenHash,
      rotatedAt: now,
      lastUsedAt: now,
    },
  });
  if (count !== 1) throw sessionExpired();
  return {
    ...sessionResponse(user, session.id),
    refreshToken: next,
    refreshTokenExpiresAt: session.expiresAt,
  };
}

export async function logout(rawToken: string | undefined, meta: RequestMeta): Promise<void> {
  if (!rawToken) return;
  const session = await prisma.platformSession.findUnique({
    where: { refreshTokenHash: sha256(rawToken) },
    select: { id: true, platformUserId: true, revokedAt: true },
  });
  if (!session || session.revokedAt) return;
  await revokePlatformSession(session.id, 'logout');
  await audit(session.platformUserId, 'platform.auth.logout', meta, undefined, {
    type: 'platform_session',
    id: session.id,
  });
}

export async function me(platformUserId: string, sessionId: string) {
  const user = await prisma.platformUser.findUniqueOrThrow({ where: { id: platformUserId } });
  const { accessToken: _t, accessTokenExpiresAt: _e, ...rest } = sessionResponse(user, sessionId);
  return rest;
}

/** Changes the operator's own password and signs out their other sessions. */
export async function changePassword(
  platformUserId: string,
  sessionId: string,
  input: ChangePasswordInput,
  meta: RequestMeta,
) {
  const user = await prisma.platformUser.findUniqueOrThrow({ where: { id: platformUserId } });
  if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
    await registerFailedAttempt(user.id, meta, 'bad_password_change');
    throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [
      { path: 'currentPassword', message: 'The current password is incorrect' },
    ]);
  }
  if (input.currentPassword === input.newPassword) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [
      { path: 'newPassword', message: 'Choose a password different from the current one' },
    ]);
  }
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.platformUser.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    await tx.platformSession.updateMany({
      where: { platformUserId: user.id, revokedAt: null, id: { not: sessionId } },
      data: { revokedAt: new Date(), revokeReason: 'password_changed' },
    });
    await recordAudit(tx, {
      tenantId: null,
      actor: { type: 'PLATFORM_USER', platformUserId: user.id },
      action: 'platform.auth.password_changed',
      entityType: 'platform_user',
      entityId: user.id,
      meta,
    });
  });
}
