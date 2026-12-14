import type {
  AuthTokenResponse,
  ChangePasswordInput,
  LoginInput,
  LoginResponse,
  ProfileUpdateInput,
} from '@linenflow/shared';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { env } from '../../config/env.js';
import { sendEmailSafely } from '../../integrations/email/email.js';
import { recordAudit } from '../../lib/audit.js';
import { loadEntitlements } from '../../lib/entitlements.js';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../../lib/crypto.js';
import { AppError, badRequest, notFound, unauthorized } from '../../lib/errors.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import {
  signAccessToken,
  signTwoFactorChallenge,
  verifyTwoFactorChallenge,
} from '../../lib/tokens.js';
import { PORTAL_NOT_IN_PLAN } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { buildMe } from './session.js';

/** Window in which a just-rotated refresh token may be presented again (lost network response). */
const REFRESH_REUSE_GRACE_MS = 30_000;

authenticator.options = { window: 1, step: 30 };

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'The workspace, email or password is incorrect');

export interface IssuedSession extends AuthTokenResponse {
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

async function findLoginUser(workspace: string, email: string) {
  const tenant = await prisma.tenant.findUnique({
    where: { slug: workspace },
    select: { id: true, status: true },
  });
  if (!tenant) return null;
  const user = await prisma.user.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email } },
  });
  if (!user || user.deletedAt) return null;
  return { tenant, user };
}

async function registerFailedAttempt(
  userId: string,
  tenantId: string,
  meta: RequestMeta,
  reason: string,
) {
  const user = await prisma.user.update({
    where: { id: userId },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  });
  await recordAudit(prisma, {
    tenantId,
    actor: { type: 'USER', userId },
    action: 'auth.login_failed',
    entityType: 'user',
    entityId: userId,
    changes: { reason, attempt: user.failedLoginCount },
    meta,
  });
  if (user.failedLoginCount >= env.LOGIN_MAX_ATTEMPTS) {
    const lockedUntil = new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60_000);
    await prisma.user.update({ where: { id: userId }, data: { lockedUntil, failedLoginCount: 0 } });
    await recordAudit(prisma, {
      tenantId,
      actor: { type: 'SYSTEM' },
      action: 'auth.account_locked',
      entityType: 'user',
      entityId: userId,
      changes: { lockedUntil: lockedUntil.toISOString() },
      meta,
    });
    await notifyUsers({
      tenantId,
      userIds: [userId],
      type: 'security.account_locked',
      severity: 'warning',
      title: 'Your account was temporarily locked',
      body: `Too many failed sign-in attempts. Sign-in is blocked for ${env.LOGIN_LOCKOUT_MINUTES} minutes.`,
      params: { minutes: env.LOGIN_LOCKOUT_MINUTES },
    });
  }
}

function assertNotLocked(lockedUntil: Date | null) {
  if (lockedUntil && lockedUntil > new Date()) {
    throw new AppError(
      423,
      'ACCOUNT_LOCKED',
      'This account is temporarily locked after too many failed attempts. Try again later or reset your password.',
    );
  }
}

function assertCanSignIn(user: { status: string }, tenantStatus: string) {
  if (user.status !== 'ACTIVE')
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
  if (tenantStatus === 'SUSPENDED' || tenantStatus === 'CANCELLED') {
    throw new AppError(403, 'TENANT_SUSPENDED', 'This workspace is not active. Contact support.');
  }
}

/** Portal (customer) accounts can only sign in while the laundry's plan includes the portal. */
async function assertAudienceAllowed(user: { roleId: string; tenantId: string }) {
  const role = await prisma.role.findUniqueOrThrow({
    where: { id: user.roleId },
    select: { audience: true },
  });
  if (role.audience !== 'CUSTOMER') return;
  const { features } = await loadEntitlements(user.tenantId);
  if (!features.customerPortal) throw PORTAL_NOT_IN_PLAN();
}

async function createSession(
  userId: string,
  tenantId: string,
  meta: RequestMeta,
  method: string,
): Promise<IssuedSession> {
  const refreshToken = randomToken(32);
  const sessionExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000);

  const session = await prisma.$transaction(async (tx) => {
    const s = await tx.userSession.create({
      data: {
        tenantId,
        userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        expiresAt: sessionExpiresAt,
      },
    });
    await tx.refreshToken.create({
      data: { sessionId: s.id, tokenHash: sha256(refreshToken), expiresAt: sessionExpiresAt },
    });
    await tx.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    await recordAudit(tx, {
      tenantId,
      actor: { type: 'USER', userId },
      action: 'auth.login',
      entityType: 'session',
      entityId: s.id,
      changes: { method },
      meta,
    });
    return s;
  });

  const access = signAccessToken({ sub: userId, tid: tenantId, sid: session.id });
  const me = await buildMe(userId, tenantId);
  return {
    ...me,
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
    refreshToken,
    refreshTokenExpiresAt: sessionExpiresAt,
  };
}

export async function login(
  input: LoginInput,
  meta: RequestMeta,
): Promise<IssuedSession | Extract<LoginResponse, { twoFactorRequired: true }>> {
  const found = await findLoginUser(input.workspace, input.email);
  if (!found) {
    await verifyAgainstDummy(input.password);
    throw invalidCredentials();
  }
  const { user, tenant } = found;
  const ok = await verifyPassword(user.passwordHash, input.password);
  // A locked account answers like an unknown one unless the password is right, so the lock
  // does not reveal which email addresses have accounts in the workspace.
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    if (!ok) throw invalidCredentials();
    assertNotLocked(user.lockedUntil);
  }
  if (!ok) {
    await registerFailedAttempt(user.id, tenant.id, meta, 'bad_password');
    throw invalidCredentials();
  }
  assertCanSignIn(user, tenant.status);
  await assertAudienceAllowed(user);

  if (user.twoFactorEnabled) {
    return { twoFactorRequired: true, challengeToken: signTwoFactorChallenge(user.id, tenant.id) };
  }
  return createSession(user.id, tenant.id, meta, 'password');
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
  // Conditional update guards against two concurrent requests using the same code.
  const { count } = await prisma.user.updateMany({
    where: {
      id: user.id,
      OR: [{ twoFactorLastUsedStep: null }, { twoFactorLastUsedStep: { lt: step } }],
    },
    data: { twoFactorLastUsedStep: step },
  });
  return count === 1;
}

export async function completeTwoFactorLogin(
  challengeToken: string,
  code: string,
  meta: RequestMeta,
): Promise<IssuedSession> {
  const challenge = verifyTwoFactorChallenge(challengeToken);
  if (!challenge)
    throw unauthorized('Your sign-in attempt expired. Please sign in again.', 'CHALLENGE_EXPIRED');
  const user = await prisma.user.findFirst({
    where: { id: challenge.userId, tenantId: challenge.tenantId, deletedAt: null },
    include: { tenant: { select: { status: true } } },
  });
  if (!user || !user.twoFactorEnabled)
    throw unauthorized('Your sign-in attempt expired. Please sign in again.', 'CHALLENGE_EXPIRED');
  assertNotLocked(user.lockedUntil);
  if (!(await consumeTotp(user, code))) {
    await registerFailedAttempt(user.id, user.tenantId, meta, 'bad_totp');
    throw new AppError(
      401,
      'INVALID_CODE',
      'The verification code is incorrect or was already used',
    );
  }
  assertCanSignIn(user, user.tenant.status);
  await assertAudienceAllowed(user);
  return createSession(user.id, user.tenantId, meta, 'password+totp');
}

async function revokeSession(sessionId: string, reason: string) {
  await prisma.userSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
  realtime.disconnectSession(sessionId);
}

export async function refresh(rawToken: string, meta: RequestMeta): Promise<IssuedSession> {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: {
      session: {
        include: {
          user: { select: { id: true, status: true, deletedAt: true } },
          tenant: {
            select: { status: true, settings: { select: { sessionTimeoutMinutes: true } } },
          },
        },
      },
    },
  });
  if (!record) throw unauthorized('Session expired. Please sign in again.', 'SESSION_INVALID');
  const { session } = record;
  const now = new Date();

  if (record.rotatedAt) {
    const successor = record.replacedById
      ? await prisma.refreshToken.findUnique({ where: { id: record.replacedById } })
      : null;
    const withinGrace = now.getTime() - record.rotatedAt.getTime() < REFRESH_REUSE_GRACE_MS;
    if (!(withinGrace && successor && !successor.rotatedAt)) {
      // A rotated token was replayed: assume theft and kill the whole session family.
      await revokeSession(session.id, 'token_reuse');
      await recordAudit(prisma, {
        tenantId: session.tenantId,
        actor: { type: 'SYSTEM' },
        action: 'auth.refresh_token_reuse',
        entityType: 'session',
        entityId: session.id,
        changes: { userId: session.userId },
        meta,
      });
      await notifyUsers({
        tenantId: session.tenantId,
        userIds: [session.userId],
        type: 'security.session_revoked',
        severity: 'critical',
        title: 'A session was signed out for your protection',
        body: 'An old sign-in token was reused. If this was not you, change your password.',
      });
      throw unauthorized('Session expired. Please sign in again.', 'SESSION_INVALID');
    }
  }

  if (session.revokedAt || session.expiresAt <= now || record.expiresAt <= now) {
    throw unauthorized('Session expired. Please sign in again.', 'SESSION_INVALID');
  }
  const idleMinutes = session.tenant.settings?.sessionTimeoutMinutes ?? 480;
  if (now.getTime() - session.lastUsedAt.getTime() > idleMinutes * 60_000) {
    await revokeSession(session.id, 'idle_timeout');
    throw unauthorized('You were signed out after a period of inactivity.', 'SESSION_IDLE_TIMEOUT');
  }
  if (session.user.status !== 'ACTIVE' || session.user.deletedAt) {
    await revokeSession(session.id, 'user_disabled');
    throw unauthorized('Account is disabled', 'ACCOUNT_DISABLED');
  }
  if (session.tenant.status === 'SUSPENDED' || session.tenant.status === 'CANCELLED') {
    throw new AppError(403, 'TENANT_SUSPENDED', 'This workspace is not active. Contact support.');
  }

  const next = randomToken(32);
  await prisma.$transaction(async (tx) => {
    // Within the grace window the unused successor is retired so only the newest token is valid.
    if (record.rotatedAt && record.replacedById) {
      await tx.refreshToken.update({
        where: { id: record.replacedById },
        data: { rotatedAt: now },
      });
    }
    const created = await tx.refreshToken.create({
      data: { sessionId: session.id, tokenHash: sha256(next), expiresAt: session.expiresAt },
    });
    // Conditional update: if two requests race with the same fresh token, only one wins.
    const { count } = await tx.refreshToken.updateMany({
      where: { id: record.id, ...(record.rotatedAt ? {} : { rotatedAt: null }) },
      data: { rotatedAt: record.rotatedAt ?? now, replacedById: created.id },
    });
    if (count !== 1)
      throw unauthorized('Session expired. Please sign in again.', 'SESSION_INVALID');
    await tx.userSession.update({ where: { id: session.id }, data: { lastUsedAt: now } });
  });

  const access = signAccessToken({ sub: session.userId, tid: session.tenantId, sid: session.id });
  const me = await buildMe(session.userId, session.tenantId);
  return {
    ...me,
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
    refreshToken: next,
    refreshTokenExpiresAt: session.expiresAt,
  };
}

export async function logout(rawToken: string | undefined, meta: RequestMeta): Promise<void> {
  if (!rawToken) return;
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    select: { session: { select: { id: true, userId: true, tenantId: true, revokedAt: true } } },
  });
  if (!record || record.session.revokedAt) return;
  await revokeSession(record.session.id, 'logout');
  await recordAudit(prisma, {
    tenantId: record.session.tenantId,
    actor: { type: 'USER', userId: record.session.userId },
    action: 'auth.logout',
    entityType: 'session',
    entityId: record.session.id,
    meta,
  });
}

// ─── Password reset ─────────────────────────────────────────────────────────

export async function requestPasswordReset(
  workspace: string,
  email: string,
  meta: RequestMeta,
): Promise<void> {
  const found = await findLoginUser(workspace, email);
  if (!found || found.user.status !== 'ACTIVE') return; // Same response either way: no enumeration.
  const { user, tenant } = found;
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_TTL_MINUTES * 60_000);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    await tx.passwordResetToken.create({
      data: { userId: user.id, tokenHash: sha256(token), expiresAt },
    });
    await recordAudit(tx, {
      tenantId: tenant.id,
      actor: { type: 'USER', userId: user.id },
      action: 'auth.password_reset_requested',
      entityType: 'user',
      entityId: user.id,
      meta,
    });
  });

  const link = `${env.APP_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
  await sendEmailSafely({
    to: user.email,
    subject: 'Reset your LinenFlow password',
    text:
      `Hello ${user.name},\n\nWe received a request to reset your LinenFlow password for workspace "${workspace}".\n` +
      `Open this link within ${env.PASSWORD_RESET_TTL_MINUTES} minutes to choose a new password:\n\n${link}\n\n` +
      `If you did not request this, you can ignore this email.`,
  });
}

export async function resetPassword(
  token: string,
  password: string,
  meta: RequestMeta,
): Promise<void> {
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { id: true, tenantId: true, status: true, deletedAt: true } } },
  });
  if (
    !record ||
    record.usedAt ||
    record.expiresAt < new Date() ||
    record.user.deletedAt ||
    record.user.status !== 'ACTIVE'
  ) {
    throw badRequest('This reset link is invalid or has expired. Request a new one.');
  }
  const passwordHash = await hashPassword(password);
  const { user } = record;
  const sessions = await prisma.$transaction(async (tx) => {
    const { count } = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count !== 1)
      throw badRequest('This reset link is invalid or has expired. Request a new one.');
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    const active = await tx.userSession.findMany({
      where: { userId: user.id, revokedAt: null },
      select: { id: true },
    });
    await tx.userSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'password_reset' },
    });
    await recordAudit(tx, {
      tenantId: user.tenantId,
      actor: { type: 'USER', userId: user.id },
      action: 'auth.password_reset',
      entityType: 'user',
      entityId: user.id,
      meta,
    });
    return active;
  });
  sessions.forEach((s) => realtime.disconnectSession(s.id));
  await notifyUsers({
    tenantId: user.tenantId,
    userIds: [user.id],
    type: 'security.password_reset',
    severity: 'warning',
    title: 'Your password was reset',
    body: 'All other sessions were signed out. If this was not you, contact your administrator.',
  });
}

export async function changePassword(
  userId: string,
  tenantId: string,
  sessionId: string,
  input: ChangePasswordInput,
  meta: RequestMeta,
) {
  const user = await prisma.user.findFirstOrThrow({ where: { id: userId, tenantId } });
  if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [
      { path: 'currentPassword', message: 'Current password is incorrect' },
    ]);
  }
  if (await verifyPassword(user.passwordHash, input.newPassword)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [
      { path: 'newPassword', message: 'Choose a password you have not used here before' },
    ]);
  }
  const passwordHash = await hashPassword(input.newPassword);
  const others = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    const sessions = await tx.userSession.findMany({
      where: { userId, revokedAt: null, id: { not: sessionId } },
      select: { id: true },
    });
    await tx.userSession.updateMany({
      where: { userId, revokedAt: null, id: { not: sessionId } },
      data: { revokedAt: new Date(), revokeReason: 'password_changed' },
    });
    await recordAudit(tx, {
      tenantId,
      actor: { type: 'USER', userId },
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: userId,
      changes: { otherSessionsRevoked: sessions.length },
      meta,
    });
    return sessions;
  });
  others.forEach((s) => realtime.disconnectSession(s.id));
  await notifyUsers({
    tenantId,
    userIds: [userId],
    type: 'security.password_changed',
    severity: 'info',
    title: 'Your password was changed',
    body: others.length ? `${others.length} other session(s) were signed out.` : undefined,
    params: { count: others.length },
  });
}

// ─── Two-factor authentication ─────────────────────────────────────────────

export async function beginTwoFactorSetup(userId: string, tenantId: string) {
  const user = await prisma.user.findFirstOrThrow({
    where: { id: userId, tenantId },
    include: { tenant: { select: { slug: true } } },
  });
  if (user.twoFactorEnabled) throw badRequest('Two-factor authentication is already enabled');
  const secret = authenticator.generateSecret(20);
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorSecretEnc: encryptSecret(secret), twoFactorLastUsedStep: null },
  });
  const otpauthUrl = authenticator.keyuri(
    `${user.email} (${user.tenant.slug})`,
    'LinenFlow',
    secret,
  );
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
  return { otpauthUrl, qrCodeDataUrl, secret };
}

export async function enableTwoFactor(
  userId: string,
  tenantId: string,
  code: string,
  meta: RequestMeta,
) {
  const user = await prisma.user.findFirstOrThrow({ where: { id: userId, tenantId } });
  if (user.twoFactorEnabled) throw badRequest('Two-factor authentication is already enabled');
  if (!user.twoFactorSecretEnc) throw badRequest('Start the setup first');
  if (!(await consumeTotp(user, code))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [
      { path: 'code', message: 'The code is incorrect' },
    ]);
  }
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { twoFactorEnabled: true } });
    await recordAudit(tx, {
      tenantId,
      actor: { type: 'USER', userId },
      action: 'auth.2fa_enabled',
      entityType: 'user',
      entityId: userId,
      meta,
    });
  });
  await notifyUsers({
    tenantId,
    userIds: [userId],
    type: 'security.2fa_enabled',
    severity: 'success',
    title: 'Two-factor authentication enabled',
  });
}

export async function disableTwoFactor(
  userId: string,
  tenantId: string,
  password: string,
  code: string,
  meta: RequestMeta,
) {
  const user = await prisma.user.findFirstOrThrow({ where: { id: userId, tenantId } });
  if (!user.twoFactorEnabled) throw badRequest('Two-factor authentication is not enabled');
  const passwordOk = await verifyPassword(user.passwordHash, password);
  const codeOk = passwordOk && (await consumeTotp(user, code));
  if (!passwordOk || !codeOk) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [
      {
        path: passwordOk ? 'code' : 'password',
        message: passwordOk ? 'The code is incorrect' : 'Password is incorrect',
      },
    ]);
  }
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, twoFactorSecretEnc: null, twoFactorLastUsedStep: null },
    });
    await recordAudit(tx, {
      tenantId,
      actor: { type: 'USER', userId },
      action: 'auth.2fa_disabled',
      entityType: 'user',
      entityId: userId,
      meta,
    });
  });
  await notifyUsers({
    tenantId,
    userIds: [userId],
    type: 'security.2fa_disabled',
    severity: 'warning',
    title: 'Two-factor authentication disabled',
  });
}

// ─── Sessions & profile ─────────────────────────────────────────────────────

export async function listSessions(userId: string, tenantId: string, currentSessionId: string) {
  const sessions = await prisma.userSession.findMany({
    where: { userId, tenantId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: 'desc' },
    take: 50,
  });
  return sessions.map((s) => ({
    id: s.id,
    ip: s.ip,
    userAgent: s.userAgent,
    createdAt: s.createdAt.toISOString(),
    lastUsedAt: s.lastUsedAt.toISOString(),
    current: s.id === currentSessionId,
  }));
}

export async function revokeOwnSession(
  userId: string,
  tenantId: string,
  sessionId: string,
  meta: RequestMeta,
) {
  const session = await prisma.userSession.findFirst({
    where: { id: sessionId, userId, tenantId, revokedAt: null },
  });
  if (!session) throw notFound('Session');
  await revokeSession(session.id, 'user_revoked');
  await recordAudit(prisma, {
    tenantId,
    actor: { type: 'USER', userId },
    action: 'auth.session_revoked',
    entityType: 'session',
    entityId: sessionId,
    meta,
  });
}

export async function updateProfile(
  userId: string,
  tenantId: string,
  input: ProfileUpdateInput,
  meta: RequestMeta,
) {
  const before = await prisma.user.findFirstOrThrow({ where: { id: userId, tenantId } });
  const data = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.locale !== undefined ? { locale: input.locale } : {}),
  };
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data });
    await recordAudit(tx, {
      tenantId,
      actor: { type: 'USER', userId },
      action: 'user.profile_updated',
      entityType: 'user',
      entityId: userId,
      changes: Object.fromEntries(
        Object.entries(data).map(([k, v]) => [
          k,
          { from: before[k as keyof typeof before] ?? null, to: v },
        ]),
      ),
      meta,
    });
  });
  return buildMe(userId, tenantId);
}
