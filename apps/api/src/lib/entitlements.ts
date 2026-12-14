import {
  featureSet,
  subscriptionAccess,
  type FeatureSet,
  type SubscriptionAccess,
  type TenantFeature,
} from '@linenflow/shared';
import { AppError } from './errors.js';
import { prisma } from './prisma.js';

/**
 * What a workspace is entitled to: its current subscription and plan, the features the plan grants
 * (after per-workspace overrides) and its user and branch limits (after per-workspace overrides).
 *
 * A workspace has one current subscription: the newest one. Older rows are history.
 */
export interface Entitlements {
  subscription: {
    id: string;
    status: string;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
  } | null;
  plan: { id: string; code: string; name: string } | null;
  access: SubscriptionAccess;
  features: FeatureSet;
  limits: { maxUsers: number; maxBranches: number };
}

/** Prisma `include` (relations only) for the tenant data entitlements are computed from. */
export const entitlementInclude = {
  featureOverrides: { select: { feature: true, enabled: true } },
  subscriptions: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      status: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      plan: {
        select: {
          id: true,
          code: true,
          name: true,
          features: true,
          maxUsers: true,
          maxBranches: true,
        },
      },
    },
  },
};

/** Prisma `select` for the tenant fields entitlements are computed from. */
export const entitlementSelect = {
  maxUsersOverride: true,
  maxBranchesOverride: true,
  ...entitlementInclude,
};

export interface EntitlementSource {
  maxUsersOverride: number | null;
  maxBranchesOverride: number | null;
  featureOverrides: { feature: string; enabled: boolean }[];
  subscriptions: {
    id: string;
    status: string;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
    plan: {
      id: string;
      code: string;
      name: string;
      features: unknown;
      maxUsers: number;
      maxBranches: number;
    };
  }[];
}

export function computeEntitlements(t: EntitlementSource, now = new Date()): Entitlements {
  const sub = t.subscriptions[0] ?? null;
  const plan = sub?.plan ?? null;
  return {
    subscription: sub
      ? {
          id: sub.id,
          status: sub.status,
          trialEndsAt: sub.trialEndsAt,
          currentPeriodEnd: sub.currentPeriodEnd,
        }
      : null,
    plan: plan ? { id: plan.id, code: plan.code, name: plan.name } : null,
    access: subscriptionAccess(sub, now),
    features: featureSet(plan?.features, t.featureOverrides),
    limits: {
      maxUsers: t.maxUsersOverride ?? plan?.maxUsers ?? 0,
      maxBranches: t.maxBranchesOverride ?? plan?.maxBranches ?? 0,
    },
  };
}

export async function loadEntitlements(tenantId: string): Promise<Entitlements> {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: entitlementSelect,
  });
  return computeEntitlements(tenant);
}

export function featureNotInPlan(feature: TenantFeature): AppError {
  return new AppError(
    402,
    'FEATURE_NOT_IN_PLAN',
    'Your plan does not include this feature. Upgrade your plan to use it.',
    [{ path: 'feature', message: feature }],
  );
}

export async function assertFeature(tenantId: string, feature: TenantFeature): Promise<void> {
  const { features } = await loadEntitlements(tenantId);
  if (!features[feature]) throw featureNotInPlan(feature);
}

export function subscriptionInactive(): AppError {
  return new AppError(
    402,
    'SUBSCRIPTION_INACTIVE',
    'Your subscription is not active, so this workspace is read-only. Renew it on the Billing page.',
  );
}
