import { Prisma } from '@prisma/client';

/**
 * Subscription plans offered by the platform. Seeded idempotently (existing plans are never
 * overwritten, so prices edited by the operator survive redeploys).
 */
export const DEFAULT_PLANS: Prisma.SubscriptionPlanCreateInput[] = [
  {
    code: 'starter',
    name: 'Starter',
    description: 'One branch and a small team getting started with digital operations.',
    currency: 'USD',
    monthlyPrice: new Prisma.Decimal('49.00'),
    maxBranches: 1,
    maxUsers: 10,
    features: { customerPortal: false, advancedReports: false, offlineMode: true, api: false },
    sortOrder: 1,
  },
  {
    code: 'professional',
    name: 'Professional',
    description: 'Multi-branch laundries serving hotels and resorts.',
    currency: 'USD',
    monthlyPrice: new Prisma.Decimal('149.00'),
    maxBranches: 5,
    maxUsers: 50,
    features: { customerPortal: true, advancedReports: true, offlineMode: true, api: false },
    sortOrder: 2,
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    description: 'Large operations with custom limits and integrations.',
    currency: 'USD',
    monthlyPrice: new Prisma.Decimal('399.00'),
    maxBranches: 50,
    maxUsers: 500,
    features: { customerPortal: true, advancedReports: true, offlineMode: true, api: true },
    sortOrder: 3,
  },
];

export async function seedDefaultPlans(client: {
  subscriptionPlan: { upsert: (args: Prisma.SubscriptionPlanUpsertArgs) => Promise<unknown> };
}) {
  for (const plan of DEFAULT_PLANS) {
    await client.subscriptionPlan.upsert({ where: { code: plan.code }, update: {}, create: plan });
  }
}
