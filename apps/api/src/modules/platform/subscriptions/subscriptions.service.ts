/**
 * Subscriptions as operators manage them: plan changes, trial extensions, payments recorded by hand
 * (bank transfer, mobile money received outside the app …) and cancellations.
 *
 * Rules:
 *  - A recorded payment is never edited or deleted. A wrong one is voided with a reason.
 *  - The paid period of a subscription follows its newest non-voided payment (by period end).
 *    Recording or voiding a payment recomputes it; with no payment left the subscription returns
 *    to its trial if that is still running, otherwise it expires.
 *  - Every change takes the subscription's `version` (optimistic concurrency): a stale version
 *    answers 409 SUBSCRIPTION_VERSION_CONFLICT.
 *  - The status follows `subscriptionAccess` in @linenflow/shared: a period that ended is PAST_DUE
 *    for SUBSCRIPTION_GRACE_DAYS, then EXPIRED.
 */
import {
  SUBSCRIPTION_GRACE_DAYS,
  subscriptionAccess,
  type PlatformPaymentDto,
  type PlatformSubscriptionDto,
  type SubscriptionCancelInput,
  type SubscriptionExtendTrialInput,
  type SubscriptionPaymentInput,
  type SubscriptionPaymentMethod,
  type SubscriptionPlanChangeInput,
  type SubscriptionVoidPaymentInput,
} from '@linenflow/shared';
import type { Prisma, SubscriptionStatus } from '@prisma/client';
import { AppError, conflict, notFound, validationError } from '../../../lib/errors.js';
import { money } from '../../../lib/money.js';
import { prisma } from '../../../lib/prisma.js';
import type { RequestMeta } from '../../../lib/request-meta.js';
import { iso, operatorAudit, personRef } from '../common.js';
import type { PlatformAuthContext } from '../platform-principal.js';
import { realtime } from '../../../realtime/realtime.js';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;

export const subscriptionInclude = {
  plan: { select: { id: true, code: true, name: true, monthlyPrice: true, currency: true } },
} satisfies Prisma.SubscriptionInclude;
type SubscriptionRow = Prisma.SubscriptionGetPayload<{ include: typeof subscriptionInclude }>;

export const paymentInclude = {
  plan: { select: { id: true, code: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
} satisfies Prisma.SubscriptionPaymentInclude;
type PaymentRow = Prisma.SubscriptionPaymentGetPayload<{ include: typeof paymentInclude }>;

export function subscriptionDto(s: SubscriptionRow, now = new Date()): PlatformSubscriptionDto {
  return {
    id: s.id,
    status: s.status,
    access: subscriptionAccess(s, now),
    plan: {
      id: s.plan.id,
      code: s.plan.code,
      name: s.plan.name,
      monthlyPrice: money(s.plan.monthlyPrice),
      currency: s.plan.currency,
    },
    trialEndsAt: iso(s.trialEndsAt),
    currentPeriodStart: iso(s.currentPeriodStart),
    currentPeriodEnd: iso(s.currentPeriodEnd),
    pastDueAt: iso(s.pastDueAt),
    cancelledAt: iso(s.cancelledAt),
    notes: s.notes,
    version: s.version,
    createdAt: s.createdAt.toISOString(),
  };
}

export function paymentDto(
  p: PaymentRow,
  operators: Map<string, string> = new Map(),
): PlatformPaymentDto {
  return {
    id: p.id,
    subscriptionId: p.subscriptionId,
    plan: p.plan,
    amount: money(p.amount),
    currency: p.currency,
    method: p.method as SubscriptionPaymentMethod,
    reference: p.reference,
    paidAt: p.paidAt.toISOString(),
    periodStart: p.periodStart.toISOString(),
    periodEnd: p.periodEnd.toISOString(),
    notes: p.notes,
    recordedBy: personRef(p.recordedBy),
    voidedAt: iso(p.voidedAt),
    voidedBy:
      p.voidedById && operators.has(p.voidedById)
        ? { id: p.voidedById, name: operators.get(p.voidedById)! }
        : null,
    voidReason: p.voidReason,
    createdAt: p.createdAt.toISOString(),
  };
}

/** Names of the operators who voided some of `payments`. */
export async function voiderNames(payments: { voidedById: string | null }[]) {
  const ids = [...new Set(payments.map((p) => p.voidedById).filter((x): x is string => !!x))];
  if (!ids.length) return new Map<string, string>();
  const ops = await prisma.platformUser.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(ops.map((o) => [o.id, o.name]));
}

export async function currentSubscription(db: Tx | typeof prisma, tenantId: string) {
  return db.subscription.findFirst({
    where: { tenantId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: subscriptionInclude,
  });
}

/** Status of a paid period that ends at `end`, seen at `now` (agrees with subscriptionAccess). */
export function statusForPeriodEnd(end: Date, now: Date): SubscriptionStatus {
  if (end > now) return 'ACTIVE';
  return now.getTime() < end.getTime() + SUBSCRIPTION_GRACE_DAYS * DAY_MS ? 'PAST_DUE' : 'EXPIRED';
}

/**
 * Recomputes the period and status of a subscription from its non-voided payments. A cancelled
 * subscription is history and keeps its status.
 */
export async function recomputeFromPayments(
  tx: Tx,
  sub: { id: string; status: SubscriptionStatus; trialEndsAt: Date | null },
  now: Date,
): Promise<Prisma.SubscriptionUpdateInput> {
  if (sub.status === 'CANCELLED') return {};
  const latest = await tx.subscriptionPayment.findFirst({
    where: { subscriptionId: sub.id, voidedAt: null },
    orderBy: [{ periodEnd: 'desc' }, { createdAt: 'desc' }],
  });
  if (latest) {
    const status = statusForPeriodEnd(latest.periodEnd, now);
    return {
      status,
      currentPeriodStart: latest.periodStart,
      currentPeriodEnd: latest.periodEnd,
      pastDueAt: status === 'ACTIVE' ? null : latest.periodEnd,
    };
  }
  const trialRunning = sub.trialEndsAt !== null && sub.trialEndsAt > now;
  return {
    status: trialRunning ? 'TRIALING' : 'EXPIRED',
    currentPeriodStart: null,
    currentPeriodEnd: sub.trialEndsAt,
    pastDueAt: null,
  };
}

const versionConflict = () =>
  new AppError(
    409,
    'SUBSCRIPTION_VERSION_CONFLICT',
    'The subscription was changed by someone else. Reload it and try again.',
  );

/** Locks the subscription for this change: bumps the version or fails on a stale one. */
async function claimVersion(tx: Tx, id: string, version: number) {
  const { count } = await tx.subscription.updateMany({
    where: { id, version },
    data: { version: { increment: 1 } },
  });
  if (count !== 1) throw versionConflict();
}

async function loadCurrent(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw notFound('Workspace');
  const sub = await currentSubscription(prisma, tenantId);
  if (!sub) throw notFound('Subscription');
  return sub;
}

export async function getSubscription(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw notFound('Workspace');
  const [subs, payments] = await Promise.all([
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
  ]);
  const names = await voiderNames(payments);
  const now = new Date();
  return {
    subscription: subs[0] ? subscriptionDto(subs[0], now) : null,
    history: subs.slice(1).map((s) => subscriptionDto(s, now)),
    payments: payments.map((p) => paymentDto(p, names)),
  };
}

/** Answers with the new state after a change and tells the workspace's open apps to reload. */
async function reload(tenantId: string) {
  realtime.toTenant(tenantId, 'tenant:changed', {});
  return getSubscription(tenantId);
}

export async function changePlan(
  operator: PlatformAuthContext,
  tenantId: string,
  input: SubscriptionPlanChangeInput,
  meta: RequestMeta,
) {
  const sub = await loadCurrent(tenantId);
  if (sub.status === 'CANCELLED')
    throw conflict(
      'A cancelled subscription cannot change plan. Record a payment to start a new one.',
      'SUBSCRIPTION_CANCELLED',
    );
  const plan = await prisma.subscriptionPlan.findUnique({ where: { code: input.planCode } });
  if (!plan || !plan.isActive)
    throw validationError([{ path: 'planCode', message: 'Choose an active plan' }]);
  if (plan.id === sub.planId) return reload(tenantId);
  await prisma.$transaction(async (tx) => {
    await claimVersion(tx, sub.id, input.version);
    await tx.subscription.update({ where: { id: sub.id }, data: { planId: plan.id } });
    await operatorAudit(tx, operator, meta, 'platform.subscription.plan_changed', {
      tenantId,
      entityType: 'subscription',
      entityId: sub.id,
      changes: { plan: { from: sub.plan.code, to: plan.code } },
    });
  });
  return reload(tenantId);
}

export async function extendTrial(
  operator: PlatformAuthContext,
  tenantId: string,
  input: SubscriptionExtendTrialInput,
  meta: RequestMeta,
) {
  const sub = await loadCurrent(tenantId);
  const paid = await prisma.subscriptionPayment.count({
    where: { subscriptionId: sub.id, voidedAt: null },
  });
  const isTrial = sub.status === 'TRIALING' || (sub.status === 'EXPIRED' && paid === 0);
  if (!isTrial) throw conflict('Only a trial can be extended', 'NOT_A_TRIAL');
  const now = new Date();
  const base = sub.trialEndsAt && sub.trialEndsAt > now ? sub.trialEndsAt : now;
  const trialEndsAt = new Date(base.getTime() + input.days * DAY_MS);
  await prisma.$transaction(async (tx) => {
    await claimVersion(tx, sub.id, input.version);
    await tx.subscription.update({
      where: { id: sub.id },
      data: { status: 'TRIALING', trialEndsAt, currentPeriodEnd: trialEndsAt, pastDueAt: null },
    });
    await operatorAudit(tx, operator, meta, 'platform.subscription.trial_extended', {
      tenantId,
      entityType: 'subscription',
      entityId: sub.id,
      changes: {
        days: input.days,
        trialEndsAt: { from: iso(sub.trialEndsAt), to: trialEndsAt.toISOString() },
        status: { from: sub.status, to: 'TRIALING' },
      },
    });
  });
  return reload(tenantId);
}

export async function recordPayment(
  operator: PlatformAuthContext,
  tenantId: string,
  input: SubscriptionPaymentInput,
  meta: RequestMeta,
) {
  const current = await loadCurrent(tenantId);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await claimVersion(tx, current.id, input.version);
    // Paying again after a cancellation starts a new subscription; the old one stays as history.
    const sub =
      current.status === 'CANCELLED'
        ? await tx.subscription.create({
            data: { tenantId, planId: current.planId, status: 'ACTIVE' },
          })
        : current;
    const payment = await tx.subscriptionPayment.create({
      data: {
        tenantId,
        subscriptionId: sub.id,
        planId: sub.planId,
        amount: input.amount,
        currency: input.currency,
        method: input.method,
        reference: input.reference || null,
        paidAt: new Date(input.paidAt),
        periodStart: new Date(input.periodStart),
        periodEnd: new Date(input.periodEnd),
        notes: input.notes || null,
        recordedById: operator.platformUserId,
      },
    });
    const update = await recomputeFromPayments(tx, { ...sub, status: 'ACTIVE' }, now);
    await tx.subscription.update({ where: { id: sub.id }, data: update });
    const tenant = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { status: true },
    });
    if (tenant.status === 'TRIAL') {
      await tx.tenant.update({
        where: { id: tenantId },
        data: { status: 'ACTIVE', statusChangedAt: now, statusReason: null },
      });
    }
    await operatorAudit(tx, operator, meta, 'platform.subscription.payment_recorded', {
      tenantId,
      entityType: 'subscription_payment',
      entityId: payment.id,
      changes: {
        subscriptionId: sub.id,
        amount: input.amount,
        currency: input.currency,
        method: input.method,
        reference: input.reference ?? null,
        paidAt: input.paidAt,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        status: { from: current.status, to: update.status ?? sub.status },
        ...(sub.id !== current.id ? { newSubscription: true } : {}),
        ...(tenant.status === 'TRIAL' ? { tenantStatus: { from: 'TRIAL', to: 'ACTIVE' } } : {}),
      },
    });
  });
  return reload(tenantId);
}

export async function voidPayment(
  operator: PlatformAuthContext,
  tenantId: string,
  paymentId: string,
  input: SubscriptionVoidPaymentInput,
  meta: RequestMeta,
) {
  const payment = await prisma.subscriptionPayment.findFirst({
    where: { id: paymentId, tenantId },
    include: { subscription: true },
  });
  if (!payment) throw notFound('Payment');
  if (payment.voidedAt) throw conflict('This payment is already void', 'PAYMENT_ALREADY_VOID');
  const sub = payment.subscription;
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await claimVersion(tx, sub.id, input.version);
    const { count } = await tx.subscriptionPayment.updateMany({
      where: { id: payment.id, voidedAt: null },
      data: { voidedAt: now, voidedById: operator.platformUserId, voidReason: input.reason },
    });
    if (count !== 1) throw conflict('This payment is already void', 'PAYMENT_ALREADY_VOID');
    const update = await recomputeFromPayments(tx, sub, now);
    if (Object.keys(update).length) {
      await tx.subscription.update({ where: { id: sub.id }, data: update });
    }
    await operatorAudit(tx, operator, meta, 'platform.subscription.payment_voided', {
      tenantId,
      entityType: 'subscription_payment',
      entityId: payment.id,
      changes: {
        reason: input.reason,
        amount: money(payment.amount),
        currency: payment.currency,
        subscriptionId: sub.id,
        status: { from: sub.status, to: update.status ?? sub.status },
        currentPeriodEnd: {
          from: iso(sub.currentPeriodEnd),
          to:
            update.currentPeriodEnd === undefined
              ? iso(sub.currentPeriodEnd)
              : iso(update.currentPeriodEnd as Date | null),
        },
      },
    });
  });
  return reload(tenantId);
}

export async function cancelSubscription(
  operator: PlatformAuthContext,
  tenantId: string,
  input: SubscriptionCancelInput,
  meta: RequestMeta,
) {
  const sub = await loadCurrent(tenantId);
  if (sub.status === 'CANCELLED')
    throw conflict('The subscription is already cancelled', 'SUBSCRIPTION_CANCELLED');
  await prisma.$transaction(async (tx) => {
    await claimVersion(tx, sub.id, input.version);
    await tx.subscription.update({
      where: { id: sub.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), notes: input.reason },
    });
    await operatorAudit(tx, operator, meta, 'platform.subscription.cancelled', {
      tenantId,
      entityType: 'subscription',
      entityId: sub.id,
      changes: { reason: input.reason, status: { from: sub.status, to: 'CANCELLED' } },
    });
  });
  return reload(tenantId);
}
