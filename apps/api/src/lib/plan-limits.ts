import { loadEntitlements } from './entitlements.js';
import { limitReached } from './errors.js';
import { prisma } from './prisma.js';

/** The plan of the workspace's current subscription, whatever its status. */
export async function currentPlan(tenantId: string) {
  const sub = await prisma.subscription.findFirst({
    where: { tenantId },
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

/**
 * Throws 402 PLAN_LIMIT_REACHED when adding one more `kind` would exceed the workspace's limit
 * (the plan's, or an operator's per-workspace override).
 */
export async function assertWithinLimit(
  tenantId: string,
  kind: 'users' | 'branches',
): Promise<void> {
  const ent = await loadEntitlements(tenantId);
  if (!ent.plan) throw limitReached('Your workspace has no subscription');
  const used = await usage(tenantId);
  const max = kind === 'users' ? ent.limits.maxUsers : ent.limits.maxBranches;
  if (used[kind] < max) return;
  // One sentence per kind so that the web app can translate the whole message.
  const plan = ent.plan.name;
  if (kind === 'users')
    throw limitReached(
      `Your ${plan} plan allows up to ${max} users. Upgrade your plan to add more.`,
    );
  throw limitReached(
    `Your ${plan} plan allows up to ${max} branches. Upgrade your plan to add more.`,
  );
}
