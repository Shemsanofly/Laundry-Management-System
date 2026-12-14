import { randomUUID } from 'node:crypto';
import type { tenantProfileUpdateSchema, tenantSettingsUpdateSchema } from '@linenflow/shared';
import { fileTypeFromBuffer } from 'file-type';
import type { z } from 'zod';
import { fileStorage } from '../../integrations/storage/storage.js';
import { diff, recordAudit } from '../../lib/audit.js';
import { sha256 } from '../../lib/crypto.js';
import { AppError, badRequest } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { loadEntitlements } from '../../lib/entitlements.js';
import { currentPlan, usage } from '../../lib/plan-limits.js';
import { prisma } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import { signedFileUrl } from '../../lib/signed-url.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notificationChannels } from '../notifications/notification.service.js';

const LOGO_TYPES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

const PROFILE_FIELDS = [
  'name',
  'legalName',
  'tin',
  'vrn',
  'email',
  'phone',
  'address',
  'city',
  'country',
  'website',
  'brandColor',
] as const;
const SETTINGS_FIELDS = [
  'defaultCurrency',
  'timezone',
  'locale',
  'dateFormat',
  'vatEnabled',
  'vatRatePercent',
  'invoicePrefix',
  'orderPrefix',
  'sessionTimeoutMinutes',
  'electricityTariffPerKwh',
  'waterTariffPerM3',
] as const;

export async function getTenant(auth: AuthContext) {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: auth.tenantId },
    include: { settings: true },
  });
  const s = tenant.settings!;
  return {
    profile: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      legalName: tenant.legalName,
      tin: tenant.tin,
      vrn: tenant.vrn,
      email: tenant.email,
      phone: tenant.phone,
      address: tenant.address,
      city: tenant.city,
      country: tenant.country,
      website: tenant.website,
      brandColor: tenant.brandColor,
      logoUrl: tenant.logoAttachmentId ? signedFileUrl(tenant.logoAttachmentId) : null,
      status: tenant.status,
      createdAt: tenant.createdAt.toISOString(),
    },
    settings: {
      defaultCurrency: s.defaultCurrency,
      timezone: s.timezone,
      locale: s.locale,
      dateFormat: s.dateFormat,
      vatEnabled: s.vatEnabled,
      vatRatePercent: s.vatRatePercent.toString(),
      invoicePrefix: s.invoicePrefix,
      orderPrefix: s.orderPrefix,
      sessionTimeoutMinutes: s.sessionTimeoutMinutes,
      electricityTariffPerKwh: s.electricityTariffPerKwh?.toFixed(2) ?? null,
      waterTariffPerM3: s.waterTariffPerM3?.toFixed(2) ?? null,
    },
  };
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function updateProfile(
  auth: AuthContext,
  input: z.output<typeof tenantProfileUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await prisma.tenant.findUniqueOrThrow({ where: { id: auth.tenantId } });
  await prisma.$transaction(async (tx) => {
    await tx.tenant.update({ where: { id: auth.tenantId }, data: input });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'tenant.profile_updated',
      entityType: 'tenant',
      entityId: auth.tenantId,
      changes: diff(before, input as Partial<typeof before>, PROFILE_FIELDS),
      meta,
    });
  });
  realtime.toTenant(auth.tenantId, 'tenant:changed', {});
  return getTenant(auth);
}

export async function updateSettings(
  auth: AuthContext,
  input: z.output<typeof tenantSettingsUpdateSchema>,
  meta: RequestMeta,
) {
  if (input.timezone && !isValidTimezone(input.timezone)) {
    throw badRequest('Unknown timezone', [
      { path: 'timezone', message: 'Select a valid IANA timezone' },
    ]);
  }
  const before = await auth.db.tenantSettings.findFirstOrThrow({ where: {} });
  await auth.db.$transaction(async (tx) => {
    await tx.tenantSettings.update({ where: { tenantId: auth.tenantId }, data: input });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'tenant.settings_updated',
      entityType: 'tenant',
      entityId: auth.tenantId,
      changes: diff(before, input as Partial<typeof before>, SETTINGS_FIELDS),
      meta,
    });
  });
  realtime.toTenant(auth.tenantId, 'tenant:changed', {});
  return getTenant(auth);
}

export async function uploadLogo(
  auth: AuthContext,
  file: Express.Multer.File | undefined,
  meta: RequestMeta,
) {
  if (!file)
    throw badRequest('Choose an image to upload', [
      { path: 'file', message: 'A file is required' },
    ]);
  if (file.size > LOGO_MAX_BYTES)
    throw new AppError(413, 'FILE_TOO_LARGE', 'The logo must be 2 MB or smaller');
  // Trust the file's magic bytes, never the client-declared type or extension.
  const detected = await fileTypeFromBuffer(file.buffer);
  const ext = detected ? LOGO_TYPES.get(detected.mime) : undefined;
  if (!detected || !ext)
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Upload a PNG, JPEG or WebP image');

  const key = `${auth.tenantId}/logos/${randomUUID()}.${ext}`;
  await fileStorage().put(key, file.buffer);

  const previous = await prisma.tenant.findUniqueOrThrow({
    where: { id: auth.tenantId },
    select: { logo: true },
  });
  try {
    await auth.db.$transaction(async (tx) => {
      const attachment = await tx.attachment.create({
        data: {
          tenantId: auth.tenantId,
          entityType: 'tenant_logo',
          entityId: auth.tenantId,
          fileName: file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 200) || `logo.${ext}`,
          mimeType: detected.mime,
          sizeBytes: file.size,
          storageKey: key,
          sha256: sha256(file.buffer),
          uploadedById: auth.userId,
        },
      });
      await tx.tenant.update({
        where: { id: auth.tenantId },
        data: { logoAttachmentId: attachment.id },
      });
      if (previous.logo) await tx.attachment.delete({ where: { id: previous.logo.id } });
      await recordAudit(tx, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'tenant.logo_updated',
        entityType: 'tenant',
        entityId: auth.tenantId,
        changes: { attachmentId: attachment.id, sizeBytes: file.size, mimeType: detected.mime },
        meta,
      });
    });
  } catch (err) {
    await fileStorage().remove(key);
    throw err;
  }
  if (previous.logo)
    await fileStorage()
      .remove(previous.logo.storageKey)
      .catch((err) => logger.warn({ err }, 'failed to remove old logo'));
  realtime.toTenant(auth.tenantId, 'tenant:changed', {});
  return getTenant(auth);
}

export async function removeLogo(auth: AuthContext, meta: RequestMeta) {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: auth.tenantId },
    select: { logo: true },
  });
  if (!tenant.logo) return getTenant(auth);
  const logo = tenant.logo;
  await auth.db.$transaction(async (tx) => {
    await tx.tenant.update({ where: { id: auth.tenantId }, data: { logoAttachmentId: null } });
    await tx.attachment.delete({ where: { id: logo.id } });
    await recordAudit(tx, {
      tenantId: auth.tenantId,
      actor: { type: 'USER', userId: auth.userId },
      action: 'tenant.logo_removed',
      entityType: 'tenant',
      entityId: auth.tenantId,
      meta,
    });
  });
  await fileStorage()
    .remove(logo.storageKey)
    .catch((err) => logger.warn({ err }, 'failed to remove logo file'));
  realtime.toTenant(auth.tenantId, 'tenant:changed', {});
  return getTenant(auth);
}

export async function subscriptionInfo(auth: AuthContext) {
  const [plan, used, ent] = await Promise.all([
    currentPlan(auth.tenantId),
    usage(auth.tenantId),
    loadEntitlements(auth.tenantId),
  ]);
  const sub = ent.subscription;
  return {
    plan: plan
      ? {
          code: plan.code,
          name: plan.name,
          monthlyPrice: plan.monthlyPrice.toString(),
          currency: plan.currency,
          // Effective limits: the plan's, or the workspace's agreed override.
          maxUsers: ent.limits.maxUsers,
          maxBranches: ent.limits.maxBranches,
          features: ent.features,
        }
      : null,
    status: sub?.status ?? null,
    access: ent.access,
    trialEndsAt: sub?.trialEndsAt?.toISOString() ?? null,
    currentPeriodEnd: sub?.currentPeriodEnd?.toISOString() ?? null,
    usage: used,
    channels: notificationChannels(),
  };
}

/** Workspace overview used by the Phase 1 home page. Every figure is a live query. */
export async function overview(auth: AuthContext) {
  const [activeUsers, disabledUsers, lockedUsers, twoFactorUsers, branches, roles, tenant] =
    await Promise.all([
      auth.db.user.count({ where: { deletedAt: null, status: 'ACTIVE' } }),
      auth.db.user.count({ where: { deletedAt: null, status: 'DISABLED' } }),
      auth.db.user.count({ where: { deletedAt: null, lockedUntil: { gt: new Date() } } }),
      auth.db.user.count({ where: { deletedAt: null, status: 'ACTIVE', twoFactorEnabled: true } }),
      auth.db.branch.count({ where: { isActive: true } }),
      auth.db.role.count(),
      prisma.tenant.findUniqueOrThrow({
        where: { id: auth.tenantId },
        select: { logoAttachmentId: true, tin: true, phone: true, address: true },
      }),
    ]);
  const canSeeActivity = auth.permissions.has('audit_logs.view');
  const recent = canSeeActivity
    ? await auth.db.auditLog.findMany({
        orderBy: { id: 'desc' },
        take: 8,
        include: { actorUser: { select: { id: true, name: true } } },
      })
    : [];
  return {
    counts: { activeUsers, disabledUsers, lockedUsers, twoFactorUsers, branches, roles },
    setup: {
      profileComplete: Boolean(tenant.tin && tenant.phone && tenant.address),
      logoUploaded: Boolean(tenant.logoAttachmentId),
      hasTeam: activeUsers > 1,
      twoFactorAdoptionPercent: activeUsers ? Math.round((twoFactorUsers / activeUsers) * 100) : 0,
    },
    recentActivity: recent.map((a) => ({
      id: a.id.toString(),
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      actor: a.actorUser ? { id: a.actorUser.id, name: a.actorUser.name } : null,
      actorType: a.actorType,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}
