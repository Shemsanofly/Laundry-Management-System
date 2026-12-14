import {
  BILLING_PAYMENT_HISTORY_LIMIT,
  featureSet,
  graceEndsAt,
  type BillingOverviewDto,
  type BillingPaymentMethod,
  type SubscriptionStatus,
} from '@linenflow/shared';
import { computeEntitlements, entitlementSelect } from '../../lib/entitlements.js';
import { usage } from '../../lib/plan-limits.js';
import { prisma } from '../../lib/prisma.js';
import type { AuthContext } from '../../middleware/authenticate.js';

const iso = (d: Date | null) => d?.toISOString() ?? null;

/**
 * The workspace's own billing view: current subscription, effective limits and usage, features,
 * payment history and the plans on offer. Read-only (GET), so it also works while the workspace is
 * read-only. Payment rows never carry who recorded them or internal notes.
 */
export async function billingOverview(auth: AuthContext): Promise<BillingOverviewDto> {
  const [tenant, used, current, payments, plans] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: entitlementSelect }),
    usage(auth.tenantId),
    // The newest subscription is the current one (see lib/entitlements.ts).
    auth.db.subscription.findFirst({
      orderBy: { createdAt: 'desc' },
      select: {
        status: true,
        trialEndsAt: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
        cancelledAt: true,
        plan: { select: { code: true, name: true, monthlyPrice: true, currency: true } },
      },
    }),
    auth.db.subscriptionPayment.findMany({
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      take: BILLING_PAYMENT_HISTORY_LIMIT,
      select: {
        id: true,
        amount: true,
        currency: true,
        method: true,
        reference: true,
        paidAt: true,
        periodStart: true,
        periodEnd: true,
        voidedAt: true,
        voidReason: true,
        plan: { select: { name: true } },
      },
    }),
    prisma.subscriptionPlan.findMany({
      where: { isPublic: true, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { monthlyPrice: 'asc' }],
    }),
  ]);
  const ent = computeEntitlements(tenant);
  const currentCode = current?.plan.code ?? null;

  // The current plan is listed for comparison even when it is no longer offered.
  const offered = [...plans];
  if (currentCode && !offered.some((p) => p.code === currentCode)) {
    const own = await prisma.subscriptionPlan.findUnique({ where: { code: currentCode } });
    if (own) offered.unshift(own);
  }

  return {
    subscription: current
      ? {
          status: current.status as SubscriptionStatus,
          planCode: current.plan.code,
          planName: current.plan.name,
          monthlyPrice: current.plan.monthlyPrice.toString(),
          currency: current.plan.currency,
          trialEndsAt: iso(current.trialEndsAt),
          currentPeriodStart: iso(current.currentPeriodStart),
          currentPeriodEnd: iso(current.currentPeriodEnd),
          graceEndsAt: iso(graceEndsAt(current.currentPeriodEnd)),
          cancelledAt: iso(current.cancelledAt),
        }
      : null,
    access: ent.access,
    limits: ent.limits,
    usage: used,
    features: ent.features,
    payments: payments.map((p) => ({
      id: p.id,
      amount: p.amount.toString(),
      currency: p.currency,
      method: p.method as BillingPaymentMethod,
      reference: p.reference,
      paidAt: p.paidAt.toISOString(),
      periodStart: p.periodStart.toISOString(),
      periodEnd: p.periodEnd.toISOString(),
      planName: p.plan.name,
      voided: p.voidedAt !== null,
      voidedAt: iso(p.voidedAt),
      voidReason: p.voidedAt ? p.voidReason : null,
    })),
    plans: offered.map((p) => ({
      code: p.code,
      name: p.name,
      description: p.description,
      monthlyPrice: p.monthlyPrice.toString(),
      currency: p.currency,
      maxUsers: p.maxUsers,
      maxBranches: p.maxBranches,
      // The plan's own features (no workspace overrides): what the plan offers.
      features: featureSet(p.features),
      current: p.code === currentCode,
    })),
  };
}
