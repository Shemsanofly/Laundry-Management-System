import { limitReached } from './errors.js';
import { prisma } from './prisma.js';

export async function currentPlan(tenantId: string) {
  const sub = await prisma.subscription.findFirst({
    where: { tenantId, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] } },
    orderBy: { createdAt: 'desc' },
    include: { plan: true },
  });
  return sub?.plan ?? null;
}

export async function usage(tenantId: string) {
  const [users, branches] = await Promise.all([
    prisma.user.count({ where: { tenantId, deletedAt: null, status: { not: 'DISABLED' } } }),
    prisma.branch.count({ where: { tenantId } }),
  ]);
  return { users, branches };
}

/** Throws 402 PLAN_LIMIT_REACHED when adding one more `kind` would exceed the plan. */
export async function assertWithinLimit(
  tenantId: string,
  kind: 'users' | 'branches',
): Promise<void> {
  const plan = await currentPlan(tenantId);
  if (!plan) throw limitReached('Your workspace has no active subscription');
  const used = await usage(tenantId);
  const max = kind === 'users' ? plan.maxUsers : plan.maxBranches;
  if (used[kind] >= max) {
    throw limitReached(
      `Your ${plan.name} plan allows up to ${max} ${kind}. Upgrade your plan to add more.`,
    );
  }
}
