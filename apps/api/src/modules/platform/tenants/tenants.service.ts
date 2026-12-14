/**
 * Workspaces (tenants) as operators see and manage them: list and detail, onboarding, status
 * (suspend / reactivate / cancel), per-workspace limits and plan-feature overrides.
 *
 * Reading a workspace's detail or its audit log is privileged access to that workspace's data,
 * so each read is audited (`platform.tenant.viewed`, `platform.tenant.audit_viewed`) with the
 * workspace as tenant: the workspace's own audit log shows it too.
 */
import {
  featureSet,
  SUBSCRIPTION_GRACE_DAYS,
  TENANT_FEATURES,
  type platformOnboardSchema,
  type PlatformOnboardResponse,
  type PlatformTenantDetail,
  type PlatformTenantRow,
  type SubscriptionAccess,
  type TenantFeature,
  type TenantFeatureOverrideInput,
  type TenantLimitsInput,
  type TenantStatus,
} from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { env } from '../../../config/env.js';
import { sendEmailSafely } from '../../../integrations/email/email.js';
import { randomToken, sha256 } from '../../../lib/crypto.js';
import { AppError, conflict, forbidden, notFound, validationError } from '../../../lib/errors.js';
import { pageArgs, paginated } from '../../../lib/pagination.js';
import { prisma } from '../../../lib/prisma.js';
import type { RequestMeta } from '../../../lib/request-meta.js';
import { realtime } from '../../../realtime/realtime.js';
import { provisionTenant } from '../../tenant/provisioning.js';
import { auditEntryDto, auditInclude } from '../audit/audit.service.js';
import {
  CURRENT_SUBSCRIPTIONS_CTE,
  iso,
  likePattern,
  operatorAudit,
  personRef,
  sqlTimestamp,
} from '../common.js';
import type { PlatformAuthContext } from '../platform-principal.js';
import {
  currentSubscription,
  paymentDto,
  paymentInclude,
  subscriptionDto,
  subscriptionInclude,
  voiderNames,
} from '../subscriptions/subscriptions.service.js';

const DAY_MS = 86_400_000;
/** A password-set link for a new workspace owner stays valid for 3 days. */
const OWNER_LINK_TTL_HOURS = 72;

// ─── Listing ────────────────────────────────────────────────────────────────

/** SQL condition on the current subscription (`cur`) matching `subscriptionAccess`. */
export function accessCondition(access: SubscriptionAccess, now: Date): Prisma.Sql {
  const n = sqlTimestamp(now);
  const g = sqlTimestamp(new Date(now.getTime() - SUBSCRIPTION_GRACE_DAYS * DAY_MS));
  const trial = Prisma.sql`(cur.status = 'TRIALING' AND (cur."trialEndsAt" IS NULL OR cur."trialEndsAt" > ${n}))`;
  const active = Prisma.sql`(cur.status = 'ACTIVE' AND (cur."currentPeriodEnd" IS NULL OR cur."currentPeriodEnd" > ${n}))`;
  const grace = Prisma.sql`((cur.status = 'PAST_DUE' AND (cur."currentPeriodEnd" IS NULL OR cur."currentPeriodEnd" > ${n}))
    OR (cur.status IN ('ACTIVE', 'PAST_DUE') AND cur."currentPeriodEnd" <= ${n} AND cur."currentPeriodEnd" > ${g}))`;
  switch (access) {
    case 'trial':
      return trial;
    case 'active':
      return active;
    case 'grace':
      return grace;
    default:
      return Prisma.sql`NOT COALESCE(${trial} OR ${active} OR ${grace}, false)`;
  }
}

export interface TenantListQuery {
  search?: string;
  status?: TenantStatus;
  planId?: string;
  access?: SubscriptionAccess;
  page: number;
  pageSize: number;
}

/** Users counted against the plan limit, branches and newest session use, per workspace. */
export async function tenantCounts(ids: string[]) {
  if (!ids.length)
    return { users: new Map(), branches: new Map(), lastActivity: new Map() } as {
      users: Map<string, number>;
      branches: Map<string, number>;
      lastActivity: Map<string, Date | null>;
    };
  const [users, branches, sessions] = await Promise.all([
    prisma.user.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: ids }, deletedAt: null, status: { not: 'DISABLED' } },
      _count: { _all: true },
    }),
    prisma.branch.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.userSession.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: ids } },
      _max: { lastUsedAt: true },
    }),
  ]);
  return {
    users: new Map(users.map((u) => [u.tenantId, u._count._all])),
    branches: new Map(branches.map((b) => [b.tenantId, b._count._all])),
    lastActivity: new Map(sessions.map((s) => [s.tenantId, s._max.lastUsedAt])),
  };
}

export async function listTenants(q: TenantListQuery) {
  const now = new Date();
  const conds: Prisma.Sql[] = [];
  if (q.search) {
    const p = likePattern(q.search);
    conds.push(Prisma.sql`(t.name ILIKE ${p} OR t.slug ILIKE ${p})`);
  }
  if (q.status) conds.push(Prisma.sql`t.status = ${q.status}::"TenantStatus"`);
  if (q.planId) conds.push(Prisma.sql`cur."planId" = ${q.planId}`);
  if (q.access) conds.push(accessCondition(q.access, now));
  const where = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
  const { skip, take } = pageArgs(q.page, q.pageSize);
  const [idRows, countRows] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`
      WITH cur AS (${CURRENT_SUBSCRIPTIONS_CTE})
      SELECT t.id FROM "Tenant" t LEFT JOIN cur ON cur."tenantId" = t.id
      ${where}
      ORDER BY t."createdAt" DESC, t.id DESC
      LIMIT ${take} OFFSET ${skip}`,
    prisma.$queryRaw<{ count: number }[]>`
      WITH cur AS (${CURRENT_SUBSCRIPTIONS_CTE})
      SELECT COUNT(*)::int AS count FROM "Tenant" t LEFT JOIN cur ON cur."tenantId" = t.id
      ${where}`,
  ]);
  const ids = idRows.map((r) => r.id);
  const [tenants, counts] = await Promise.all([
    prisma.tenant.findMany({
      where: { id: { in: ids } },
      include: {
        subscriptions: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          include: subscriptionInclude,
        },
      },
    }),
    tenantCounts(ids),
  ]);
  const byId = new Map(tenants.map((t) => [t.id, t]));
  const data: PlatformTenantRow[] = ids.map((id) => {
    const t = byId.get(id)!;
    const sub = t.subscriptions[0];
    const dto = sub ? subscriptionDto(sub, now) : null;
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      status: t.status,
      createdAt: t.createdAt.toISOString(),
      plan: sub ? { id: sub.plan.id, code: sub.plan.code, name: sub.plan.name } : null,
      subscription: dto ? { status: dto.status, access: dto.access } : null,
      users: counts.users.get(id) ?? 0,
      branches: counts.branches.get(id) ?? 0,
      lastActivityAt: iso(counts.lastActivity.get(id)),
    };
  });
  return paginated(data, countRows[0]?.count ?? 0, q.page, q.pageSize);
}

// ─── Detail ─────────────────────────────────────────────────────────────────

export async function tenantUsage(tenantId: string, now = new Date()) {
  const [users, branches, customers, orders, storage] = await Promise.all([
    prisma.user.count({ where: { tenantId, deletedAt: null, status: { not: 'DISABLED' } } }),
    prisma.branch.count({ where: { tenantId } }),
    prisma.customer.count({ where: { tenantId } }),
    prisma.laundryOrder.count({
      where: { tenantId, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
    }),
    prisma.attachment.aggregate({ where: { tenantId }, _sum: { sizeBytes: true } }),
  ]);
  return {
    users,
    branches,
    customers,
    ordersLast30Days: orders,
    storageBytes: storage._sum.sizeBytes ?? 0,
  };
}

async function loadDetail(tenantId: string): Promise<PlatformTenantDetail> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: {
      featureOverrides: {
        include: { setBy: { select: { id: true, name: true } } },
        orderBy: { feature: 'asc' },
      },
    },
  });
  if (!tenant) throw notFound('Workspace');
  const now = new Date();
  const [subs, payments, owner, usage, lastSession, recent] = await Promise.all([
    prisma.subscription.findMany({
      where: { tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: subscriptionInclude,
    }),
    prisma.subscriptionPayment.findMany({
      where: { tenantId },
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      include: paymentInclude,
      take: 200,
    }),
    prisma.user.findFirst({
      where: { tenantId, deletedAt: null, role: { key: 'owner' } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, email: true },
    }),
    tenantUsage(tenantId, now),
    prisma.userSession.aggregate({ where: { tenantId }, _max: { lastUsedAt: true } }),
    prisma.auditLog.findMany({
      where: { tenantId },
      include: auditInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
  ]);
  const current = subs[0] ?? null;
  const plan = current
    ? await prisma.subscriptionPlan.findUnique({ where: { id: current.planId } })
    : null;
  const overrides = tenant.featureOverrides.filter((o) =>
    (TENANT_FEATURES as readonly string[]).includes(o.feature),
  );
  const names = await voiderNames(payments);
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    legalName: tenant.legalName,
    email: tenant.email,
    phone: tenant.phone,
    city: tenant.city,
    country: tenant.country,
    status: tenant.status,
    statusReason: tenant.statusReason,
    statusChangedAt: iso(tenant.statusChangedAt),
    createdAt: tenant.createdAt.toISOString(),
    owner,
    subscription: current ? subscriptionDto(current, now) : null,
    subscriptionHistory: subs.slice(1).map((s) => subscriptionDto(s, now)),
    payments: payments.map((p) => paymentDto(p, names)),
    limits: {
      plan: plan ? { maxUsers: plan.maxUsers, maxBranches: plan.maxBranches } : null,
      maxUsersOverride: tenant.maxUsersOverride,
      maxBranchesOverride: tenant.maxBranchesOverride,
      effective: {
        maxUsers: tenant.maxUsersOverride ?? plan?.maxUsers ?? 0,
        maxBranches: tenant.maxBranchesOverride ?? plan?.maxBranches ?? 0,
      },
    },
    planFeatures: featureSet(plan?.features),
    features: featureSet(plan?.features, overrides),
    featureOverrides: overrides.map((o) => ({
      feature: o.feature as TenantFeature,
      enabled: o.enabled,
      reason: o.reason,
      setBy: personRef(o.setBy),
      updatedAt: o.updatedAt.toISOString(),
    })),
    usage,
    lastActivityAt: iso(lastSession._max.lastUsedAt),
    recentAudit: recent.map(auditEntryDto),
  };
}

/** The workspace's detail. The read is audited. */
export async function getTenant(
  operator: PlatformAuthContext,
  tenantId: string,
  meta: RequestMeta,
) {
  const detail = await loadDetail(tenantId);
  await operatorAudit(prisma, operator, meta, 'platform.tenant.viewed', {
    tenantId,
    entityType: 'tenant',
    entityId: tenantId,
  });
  return detail;
}

/**
 * Answers with the detail after a change (the change itself is audited, not this read) and tells
 * the workspace's open apps to reload their session and billing data.
 */
function reload(tenantId: string) {
  realtime.toTenant(tenantId, 'tenant:changed', {});
  return loadDetail(tenantId);
}

// ─── Onboarding ─────────────────────────────────────────────────────────────

/**
 * Issues a password-set link for a workspace user (the owner of a new workspace) through the
 * password-reset machinery. Emailed when SMTP is configured; otherwise the link is returned to
 * the caller once. The token itself is only stored hashed.
 */
async function issuePasswordSetLink(
  user: { id: string; name: string; email: string },
  tenant: { name: string; slug: string },
): Promise<{ emailed: boolean; url: string; expiresAt: Date }> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + OWNER_LINK_TTL_HOURS * 3600_000);
  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    await tx.passwordResetToken.create({
      data: { userId: user.id, tokenHash: sha256(token), expiresAt },
    });
  });
  const url = `${env.APP_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
  const emailed = await sendEmailSafely({
    to: user.email,
    subject: `Your LinenFlow workspace "${tenant.name}" is ready`,
    text:
      `Hello ${user.name},\n\nA LinenFlow workspace has been created for ${tenant.name}.\n` +
      `Workspace address: ${tenant.slug}\nSign-in email: ${user.email}\n\n` +
      `Open this link within ${OWNER_LINK_TTL_HOURS} hours to choose your password:\n\n${url}\n\n` +
      `Then sign in with the workspace address and your email.`,
  });
  return { emailed, url, expiresAt };
}

function addMonths(d: Date, months: number): Date {
  const out = new Date(d);
  out.setUTCMonth(out.getUTCMonth() + months);
  return out;
}

export async function onboardTenant(
  operator: PlatformAuthContext,
  input: z.output<typeof platformOnboardSchema>,
  meta: RequestMeta,
): Promise<PlatformOnboardResponse> {
  // Starting a paid period (rather than a trial) is a billing decision.
  if (input.start === 'ACTIVE' && !operator.permissions.has('subscriptions.manage')) {
    throw forbidden('Only billing operators can start a workspace on a paid period');
  }
  const plan = await prisma.subscriptionPlan.findUnique({ where: { code: input.planCode } });
  if (!plan || !plan.isActive)
    throw validationError([{ path: 'planCode', message: 'Choose an active plan' }]);
  let created: Awaited<ReturnType<typeof provisionTenant>>;
  try {
    created = await provisionTenant({
      name: input.name,
      slug: input.slug,
      // The operator never chooses or sees the owner's password: the owner sets it through the
      // link below. Until then the account has a random password nobody knows.
      owner: {
        name: input.owner.name,
        email: input.owner.email,
        password: randomToken(32),
        phone: input.owner.phone ?? null,
      },
      planCode: plan.code,
      trialDays: input.start === 'TRIAL' ? (input.trialDays ?? env.TRIAL_DAYS) : 0,
      actor: { type: 'PLATFORM_USER', platformUserId: operator.platformUserId },
      meta,
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422)
      throw validationError((err.details ?? []).map((d) => ({ ...d, path: 'slug' })));
    throw err;
  }
  const { tenant, owner } = created;
  const now = new Date();
  if (input.start === 'ACTIVE') {
    await prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: { tenantId: tenant.id },
        data: {
          status: 'ACTIVE',
          trialEndsAt: null,
          currentPeriodStart: now,
          currentPeriodEnd: addMonths(now, input.periodMonths ?? 1),
        },
      });
      await tx.tenant.update({
        where: { id: tenant.id },
        data: { status: 'ACTIVE', statusChangedAt: now },
      });
    });
  }
  const link = await issuePasswordSetLink(owner, tenant);
  await operatorAudit(prisma, operator, meta, 'platform.tenant.onboarded', {
    tenantId: tenant.id,
    entityType: 'tenant',
    entityId: tenant.id,
    changes: {
      name: tenant.name,
      slug: tenant.slug,
      plan: plan.code,
      start: input.start,
      ...(input.start === 'TRIAL'
        ? { trialDays: input.trialDays ?? env.TRIAL_DAYS }
        : { periodMonths: input.periodMonths }),
      ownerEmail: owner.email,
      passwordLinkEmailed: link.emailed,
    },
  });
  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    owner: { id: owner.id, name: owner.name, email: owner.email },
    emailed: link.emailed,
    passwordSetUrl: link.emailed ? null : link.url,
    passwordSetExpiresAt: link.expiresAt.toISOString(),
  };
}

/** Issues a new password-set link for the workspace owner (e.g. the first one was lost). */
export async function reissueOwnerLink(
  operator: PlatformAuthContext,
  tenantId: string,
  meta: RequestMeta,
): Promise<Omit<PlatformOnboardResponse, 'tenant'>> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw notFound('Workspace');
  const found = await prisma.user.findFirst({
    where: { tenantId, deletedAt: null, status: 'ACTIVE', role: { key: 'owner' } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      email: true,
      createdAt: true,
      passwordChangedAt: true,
      lastLoginAt: true,
    },
  });
  if (!found) throw conflict('This workspace has no active owner account', 'NO_OWNER');
  // Only for an owner who has never chosen a password or signed in. A link for an account in
  // use would let an operator take it over; such owners use "Forgot password" themselves.
  // Both timestamps are written by the same insert; any password change (a reset link, a change
  // in the app, an admin reset) moves passwordChangedAt past createdAt.
  const neverActivated =
    !found.lastLoginAt && found.passwordChangedAt.getTime() === found.createdAt.getTime();
  if (!neverActivated) {
    throw conflict(
      'The owner has already set a password. They can use “Forgot password” on the sign-in page.',
      'OWNER_ALREADY_ACTIVE',
    );
  }
  const owner = { id: found.id, name: found.name, email: found.email };
  const link = await issuePasswordSetLink(owner, tenant);
  await operatorAudit(prisma, operator, meta, 'platform.tenant.owner_link_issued', {
    tenantId,
    entityType: 'user',
    entityId: owner.id,
    changes: { emailed: link.emailed },
  });
  return {
    owner,
    emailed: link.emailed,
    passwordSetUrl: link.emailed ? null : link.url,
    passwordSetExpiresAt: link.expiresAt.toISOString(),
  };
}

// ─── Status ─────────────────────────────────────────────────────────────────

/** Signs everybody in the workspace out (suspension and cancellation). */
async function revokeWorkspaceSessions(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reason: string,
) {
  const sessions = await tx.userSession.findMany({
    where: { tenantId, revokedAt: null },
    select: { id: true },
  });
  await tx.userSession.updateMany({
    where: { tenantId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
  return sessions.map((s) => s.id);
}

type StatusAction = 'suspend' | 'reactivate' | 'cancel';

export async function changeTenantStatus(
  operator: PlatformAuthContext,
  tenantId: string,
  action: StatusAction,
  reason: string,
  meta: RequestMeta,
) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw notFound('Workspace');
  const sub = await currentSubscription(prisma, tenantId);
  let next: TenantStatus;
  if (action === 'suspend') {
    if (tenant.status !== 'TRIAL' && tenant.status !== 'ACTIVE')
      throw conflict(
        'Only an active or trial workspace can be suspended',
        'TENANT_STATUS_CONFLICT',
      );
    next = 'SUSPENDED';
  } else if (action === 'reactivate') {
    if (tenant.status !== 'SUSPENDED' && tenant.status !== 'CANCELLED')
      throw conflict('This workspace is not suspended or cancelled', 'TENANT_STATUS_CONFLICT');
    next = sub?.status === 'TRIALING' ? 'TRIAL' : 'ACTIVE';
  } else {
    if (tenant.status === 'CANCELLED')
      throw conflict('This workspace is already cancelled', 'TENANT_STATUS_CONFLICT');
    next = 'CANCELLED';
  }
  const now = new Date();
  const revoked = await prisma.$transaction(async (tx) => {
    await tx.tenant.update({
      where: { id: tenantId },
      data: { status: next, statusReason: reason, statusChangedAt: now },
    });
    let subscriptionCancelled = false;
    if (
      action === 'cancel' &&
      sub &&
      (sub.status === 'TRIALING' || sub.status === 'ACTIVE' || sub.status === 'PAST_DUE')
    ) {
      // Version-checked, so a payment recorded at the same moment is not silently overwritten.
      const { count } = await tx.subscription.updateMany({
        where: { id: sub.id, version: sub.version },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          notes: reason,
          version: { increment: 1 },
        },
      });
      if (count !== 1) {
        throw new AppError(
          409,
          'SUBSCRIPTION_VERSION_CONFLICT',
          'The subscription was changed by someone else. Reload it and try again.',
        );
      }
      subscriptionCancelled = true;
    }
    const ids =
      action === 'reactivate'
        ? []
        : await revokeWorkspaceSessions(tx, tenantId, `tenant_${next.toLowerCase()}`);
    await operatorAudit(
      tx,
      operator,
      meta,
      `platform.tenant.${action === 'suspend' ? 'suspended' : action === 'cancel' ? 'cancelled' : 'reactivated'}`,
      {
        tenantId,
        entityType: 'tenant',
        entityId: tenantId,
        changes: {
          reason,
          status: { from: tenant.status, to: next },
          ...(ids.length ? { sessionsRevoked: ids.length } : {}),
          ...(subscriptionCancelled ? { subscriptionCancelled: true } : {}),
        },
      },
    );
    return ids;
  });
  revoked.forEach((id) => realtime.disconnectSession(id));
  return reload(tenantId);
}

// ─── Limits and features ────────────────────────────────────────────────────

export async function setLimits(
  operator: PlatformAuthContext,
  tenantId: string,
  input: TenantLimitsInput,
  meta: RequestMeta,
) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw notFound('Workspace');
  await prisma.$transaction(async (tx) => {
    await tx.tenant.update({
      where: { id: tenantId },
      data: {
        maxUsersOverride: input.maxUsersOverride,
        maxBranchesOverride: input.maxBranchesOverride,
      },
    });
    await operatorAudit(tx, operator, meta, 'platform.tenant.limits_changed', {
      tenantId,
      entityType: 'tenant',
      entityId: tenantId,
      changes: {
        reason: input.reason,
        maxUsersOverride: { from: tenant.maxUsersOverride, to: input.maxUsersOverride },
        maxBranchesOverride: { from: tenant.maxBranchesOverride, to: input.maxBranchesOverride },
      },
    });
  });
  return reload(tenantId);
}

export async function setFeatureOverride(
  operator: PlatformAuthContext,
  tenantId: string,
  feature: TenantFeature,
  input: TenantFeatureOverrideInput,
  meta: RequestMeta,
) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw notFound('Workspace');
  const existing = await prisma.tenantFeatureOverride.findUnique({
    where: { tenantId_feature: { tenantId, feature } },
  });
  await prisma.$transaction(async (tx) => {
    if (input.enabled === null) {
      await tx.tenantFeatureOverride.deleteMany({ where: { tenantId, feature } });
    } else {
      await tx.tenantFeatureOverride.upsert({
        where: { tenantId_feature: { tenantId, feature } },
        create: {
          tenantId,
          feature,
          enabled: input.enabled,
          reason: input.reason,
          setById: operator.platformUserId,
        },
        update: { enabled: input.enabled, reason: input.reason, setById: operator.platformUserId },
      });
    }
    await operatorAudit(
      tx,
      operator,
      meta,
      input.enabled === null ? 'platform.tenant.feature_cleared' : 'platform.tenant.feature_set',
      {
        tenantId,
        entityType: 'tenant',
        entityId: tenantId,
        changes: {
          feature,
          reason: input.reason,
          enabled: { from: existing?.enabled ?? null, to: input.enabled },
        },
      },
    );
  });
  return reload(tenantId);
}
