/**
 * Usage analytics across workspaces. Every figure is a live query; nothing is cached or estimated.
 * Months are calendar months in UTC.
 */
import {
  SUBSCRIPTION_ACCESS_LEVELS,
  TENANT_STATUSES,
  type PlatformAnalytics,
  type PlatformTenantUsageRow,
  type SubscriptionAccess,
  type TenantStatus,
} from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { pageArgs, paginated, paginationQuery, searchQuery } from '../../../lib/pagination.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { prisma } from '../../../lib/prisma.js';
import { requestMeta } from '../../../lib/request-meta.js';
import {
  auditAggregateRead,
  CURRENT_SUBSCRIPTIONS_CTE,
  iso,
  monthKeys,
  monthStart,
  sqlTimestamp,
} from '../common.js';
import { accessCondition, tenantCounts } from '../tenants/tenants.service.js';

const DAY_MS = 86_400_000;

function fillMonths(rows: { month: string; count: number }[], from: Date, to: Date) {
  const byMonth = new Map(rows.map((r) => [r.month, r.count]));
  return monthKeys(from, to).map((month) => ({ month, count: byMonth.get(month) ?? 0 }));
}

export async function platformAnalytics(now = new Date()): Promise<PlatformAnalytics> {
  const from = monthStart(now, 11);
  const accessCounts = Prisma.join(
    SUBSCRIPTION_ACCESS_LEVELS.map(
      (a) =>
        Prisma.sql`COUNT(*) FILTER (WHERE ${accessCondition(a, now)})::int AS ${Prisma.raw(`"${a}"`)}`,
    ),
    ', ',
  );
  const [byStatus, access, byPlan, newTenants, activeUsers, orders] = await Promise.all([
    prisma.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.$queryRaw<Record<SubscriptionAccess, number>[]>`
      WITH cur AS (${CURRENT_SUBSCRIPTIONS_CTE})
      SELECT ${accessCounts} FROM "Tenant" t LEFT JOIN cur ON cur."tenantId" = t.id`,
    prisma.$queryRaw<{ planId: string | null; count: number }[]>`
      WITH cur AS (${CURRENT_SUBSCRIPTIONS_CTE})
      SELECT cur."planId", COUNT(*)::int AS count
      FROM "Tenant" t LEFT JOIN cur ON cur."tenantId" = t.id
      GROUP BY cur."planId"`,
    prisma.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, COUNT(*)::int AS count
      FROM "Tenant" WHERE "createdAt" >= ${sqlTimestamp(from)} GROUP BY 1`,
    prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(DISTINCT "userId")::int AS count FROM "UserSession"
      WHERE "lastUsedAt" >= ${sqlTimestamp(new Date(now.getTime() - 30 * DAY_MS))}`,
    prisma.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, COUNT(*)::int AS count
      FROM "LaundryOrder" WHERE "createdAt" >= ${sqlTimestamp(from)} GROUP BY 1`,
  ]);
  const plans = await prisma.subscriptionPlan.findMany({
    where: { id: { in: byPlan.map((p) => p.planId).filter((x): x is string => !!x) } },
    select: { id: true, code: true, name: true },
  });
  const planById = new Map(plans.map((p) => [p.id, p]));
  const statusCounts = Object.fromEntries(TENANT_STATUSES.map((s) => [s, 0])) as Record<
    TenantStatus,
    number
  >;
  for (const s of byStatus) statusCounts[s.status] = s._count._all;
  const accessRow = access[0];
  return {
    tenants: {
      total: Object.values(statusCounts).reduce((a, b) => a + b, 0),
      byStatus: statusCounts,
      byAccess: Object.fromEntries(
        SUBSCRIPTION_ACCESS_LEVELS.map((a) => [a, Number(accessRow?.[a] ?? 0)]),
      ) as Record<SubscriptionAccess, number>,
      byPlan: byPlan
        .map((p) => ({ plan: p.planId ? (planById.get(p.planId) ?? null) : null, count: p.count }))
        .sort((a, b) => b.count - a.count),
    },
    newTenantsByMonth: fillMonths(newTenants, from, now),
    activeUsersLast30Days: activeUsers[0]?.count ?? 0,
    ordersByMonth: fillMonths(orders, from, now),
    generatedAt: now.toISOString(),
  };
}

async function tenantUsageTable(q: { search?: string; page: number; pageSize: number }) {
  const now = new Date();
  const where: Prisma.TenantWhereInput = q.search
    ? {
        OR: [
          { name: { contains: q.search, mode: 'insensitive' } },
          { slug: { contains: q.search, mode: 'insensitive' } },
        ],
      }
    : {};
  const [tenants, total] = await Promise.all([
    prisma.tenant.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        subscriptions: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { plan: { select: { code: true, name: true } } },
        },
      },
    }),
    prisma.tenant.count({ where }),
  ]);
  const ids = tenants.map((t) => t.id);
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const [counts, customers, orders, storage] = await Promise.all([
    tenantCounts(ids),
    prisma.customer.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.laundryOrder.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: ids }, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.attachment.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: ids } },
      _sum: { sizeBytes: true },
    }),
  ]);
  const map = <T extends { tenantId: string }>(rows: T[], f: (r: T) => number) =>
    new Map(rows.map((r) => [r.tenantId, f(r)]));
  const customerMap = map(customers, (r) => r._count._all);
  const orderMap = map(orders, (r) => r._count._all);
  const storageMap = map(storage, (r) => r._sum.sizeBytes ?? 0);
  const data: PlatformTenantUsageRow[] = tenants.map((t) => ({
    tenant: { id: t.id, name: t.name, slug: t.slug, status: t.status },
    plan: t.subscriptions[0]?.plan ?? null,
    users: counts.users.get(t.id) ?? 0,
    branches: counts.branches.get(t.id) ?? 0,
    customers: customerMap.get(t.id) ?? 0,
    ordersLast30Days: orderMap.get(t.id) ?? 0,
    storageBytes: storageMap.get(t.id) ?? 0,
    lastActivityAt: iso(counts.lastActivity.get(t.id)),
  }));
  return paginated(data, total, q.page, q.pageSize);
}

export const platformAnalyticsRouter = new PlatformRouter('/analytics', 'Usage analytics')
  .route({
    method: 'get',
    path: '/',
    summary: 'Platform totals: workspaces by status, plan and access, growth, activity, orders',
    permission: 'tenants.view',
    handler: async ({ req, operator }) => {
      const data = await platformAnalytics();
      await auditAggregateRead(operator, requestMeta(req), 'platform.analytics.viewed', {});
      return data;
    },
  })
  .route({
    method: 'get',
    path: '/tenants',
    summary: 'Usage per workspace',
    permission: 'tenants.view',
    query: z.object({ search: searchQuery }).extend(paginationQuery),
    handler: async ({ req, operator, query }) => {
      const data = await tenantUsageTable(query);
      await auditAggregateRead(operator, requestMeta(req), 'platform.usage.viewed', query);
      return data;
    },
  });
