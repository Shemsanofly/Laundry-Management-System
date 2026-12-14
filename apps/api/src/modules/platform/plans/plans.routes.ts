/**
 * Subscription plans. The code of a plan never changes (workspaces and payments refer to it). A
 * plan that has ever been used can be deactivated (no new subscriptions) but not deleted. Price
 * changes apply to future payments only: recorded payments keep their amount.
 */
import {
  featureSet,
  planCreateSchema,
  planUpdateSchema,
  type PlatformPlanDto,
} from '@linenflow/shared';
import type { Prisma, SubscriptionPlan } from '@prisma/client';
import { diff } from '../../../lib/audit.js';
import { conflict, notFound } from '../../../lib/errors.js';
import { money } from '../../../lib/money.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { isUniqueViolation, prisma } from '../../../lib/prisma.js';
import { requestMeta } from '../../../lib/request-meta.js';
import { operatorAudit, platformIdParams } from '../common.js';

async function activeCounts(planIds: string[]) {
  const rows = await prisma.subscription.groupBy({
    by: ['planId'],
    where: { planId: { in: planIds }, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] } },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.planId, r._count._all]));
}

function planDto(p: SubscriptionPlan, active: number): PlatformPlanDto {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    monthlyPrice: money(p.monthlyPrice),
    currency: p.currency,
    maxUsers: p.maxUsers,
    maxBranches: p.maxBranches,
    features: featureSet(p.features),
    isPublic: p.isPublic,
    isActive: p.isActive,
    sortOrder: p.sortOrder,
    activeSubscriptions: active,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

async function one(id: string) {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
  if (!plan) throw notFound('Plan');
  return planDto(plan, (await activeCounts([id])).get(id) ?? 0);
}

const AUDITED = [
  'name',
  'description',
  'monthlyPrice',
  'currency',
  'maxUsers',
  'maxBranches',
  'features',
  'isPublic',
  'isActive',
  'sortOrder',
] as const;

export const platformPlansRouter = new PlatformRouter('/plans', 'Plans')
  .route({
    method: 'get',
    path: '/',
    summary: 'Subscription plans, with the number of live subscriptions on each',
    permission: 'subscriptions.view',
    handler: async () => {
      const plans = await prisma.subscriptionPlan.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const counts = await activeCounts(plans.map((p) => p.id));
      return { data: plans.map((p) => planDto(p, counts.get(p.id) ?? 0)) };
    },
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a plan',
    permission: 'plans.manage',
    body: planCreateSchema,
    status: 201,
    handler: async ({ req, operator, body }) => {
      try {
        const plan = await prisma.$transaction(async (tx) => {
          const p = await tx.subscriptionPlan.create({
            data: { ...body, description: body.description ?? null },
          });
          await operatorAudit(tx, operator, requestMeta(req), 'platform.plan.created', {
            entityType: 'subscription_plan',
            entityId: p.id,
            changes: { ...body },
          });
          return p;
        });
        return planDto(plan, 0);
      } catch (err) {
        if (isUniqueViolation(err, 'code'))
          throw conflict('A plan with this code already exists', 'PLAN_CODE_TAKEN');
        throw err;
      }
    },
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Edit a plan (the code cannot change)',
    permission: 'plans.manage',
    params: platformIdParams,
    body: planUpdateSchema,
    handler: async ({ req, operator, params, body }) => {
      const before = await prisma.subscriptionPlan.findUnique({
        where: { id: params.id },
        include: { _count: { select: { subscriptions: true, payments: true } } },
      });
      if (!before) throw notFound('Plan');
      // Subscriptions and revenue figures read amounts in the plan's currency, so a plan in use
      // keeps it. (A new price applies from now on; recorded payments keep their own amounts.)
      if (
        body.currency !== undefined &&
        body.currency !== before.currency &&
        (before._count.subscriptions || before._count.payments)
      ) {
        throw conflict(
          'This plan has been used by a workspace, so its currency cannot change. Create a new plan instead.',
          'PLAN_IN_USE',
        );
      }
      const data: Prisma.SubscriptionPlanUpdateInput = { ...body };
      await prisma.$transaction(async (tx) => {
        const after = await tx.subscriptionPlan.update({ where: { id: params.id }, data });
        const changes = diff(before, after, AUDITED);
        if (Object.keys(changes).length) {
          await operatorAudit(tx, operator, requestMeta(req), 'platform.plan.updated', {
            entityType: 'subscription_plan',
            entityId: params.id,
            changes: { code: before.code, ...changes },
          });
        }
      });
      return one(params.id);
    },
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a plan that was never used (otherwise deactivate it)',
    permission: 'plans.manage',
    params: platformIdParams,
    handler: async ({ req, operator, params }) => {
      const plan = await prisma.subscriptionPlan.findUnique({
        where: { id: params.id },
        include: { _count: { select: { subscriptions: true, payments: true } } },
      });
      if (!plan) throw notFound('Plan');
      if (plan._count.subscriptions || plan._count.payments)
        throw conflict(
          'This plan has been used by a workspace. Deactivate it instead.',
          'PLAN_IN_USE',
        );
      await prisma.$transaction(async (tx) => {
        await tx.subscriptionPlan.delete({ where: { id: plan.id } });
        await operatorAudit(tx, operator, requestMeta(req), 'platform.plan.deleted', {
          entityType: 'subscription_plan',
          entityId: plan.id,
          changes: { code: plan.code, name: plan.name },
        });
      });
    },
  });
