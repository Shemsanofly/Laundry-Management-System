/**
 * Platform revenue from recorded subscription payments (voided ones excluded). Amounts are summed
 * per currency and never converted: there is no exchange rate anywhere in LinenFlow. Contracted
 * MRR is computed from the current monthly price of each active subscription's plan, not from
 * payments, and is labelled as such.
 */
import { revenueQuerySchema, type RevenueReport } from '@linenflow/shared';
import { type Prisma } from '@prisma/client';
import { z } from 'zod';
import { sendCsv } from '../../../lib/csv.js';
import { validationError } from '../../../lib/errors.js';
import { dec, money } from '../../../lib/money.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { prisma } from '../../../lib/prisma.js';
import { requestMeta } from '../../../lib/request-meta.js';
import { auditAggregateRead, monthStart, operatorAudit, sqlTimestamp } from '../common.js';

function range(q: { from?: string; to?: string }, now = new Date()) {
  const from = q.from ? new Date(`${q.from}-01T00:00:00.000Z`) : monthStart(now, 11);
  const toMonth = q.to ? new Date(`${q.to}-01T00:00:00.000Z`) : monthStart(now);
  if (toMonth < from)
    throw validationError([{ path: 'to', message: 'The end is before the start' }]);
  const end = new Date(Date.UTC(toMonth.getUTCFullYear(), toMonth.getUTCMonth() + 1, 1));
  if (end.getTime() - from.getTime() > 5 * 366 * 86_400_000)
    throw validationError([{ path: 'from', message: 'Choose at most 5 years' }]);
  return {
    from,
    end,
    fromKey: from.toISOString().slice(0, 7),
    toKey: toMonth.toISOString().slice(0, 7),
  };
}

export async function revenueReport(q: { from?: string; to?: string }): Promise<RevenueReport> {
  const r = range(q);
  const where: Prisma.SubscriptionPaymentWhereInput = {
    voidedAt: null,
    paidAt: { gte: r.from, lt: r.end },
  };
  const [byMonth, byPlan, totals, active] = await Promise.all([
    prisma.$queryRaw<{ month: string; currency: string; total: string; count: number }[]>`
      SELECT to_char(date_trunc('month', p."paidAt"), 'YYYY-MM') AS month, p.currency,
             SUM(p.amount)::text AS total, COUNT(*)::int AS count
      FROM "SubscriptionPayment" p
      WHERE p."voidedAt" IS NULL AND p."paidAt" >= ${sqlTimestamp(r.from)}
        AND p."paidAt" < ${sqlTimestamp(r.end)}
      GROUP BY 1, 2 ORDER BY 1, 2`,
    prisma.subscriptionPayment.groupBy({
      by: ['planId', 'currency'],
      where,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.subscriptionPayment.groupBy({
      by: ['currency'],
      where,
      _sum: { amount: true },
      _count: { _all: true },
      orderBy: { currency: 'asc' },
    }),
    prisma.subscription.findMany({
      where: { status: 'ACTIVE' },
      select: { plan: { select: { monthlyPrice: true, currency: true } } },
    }),
  ]);
  const plans = await prisma.subscriptionPlan.findMany({
    where: { id: { in: [...new Set(byPlan.map((b) => b.planId))] } },
    select: { id: true, code: true, name: true },
  });
  const planById = new Map(plans.map((p) => [p.id, p]));
  const mrr = new Map<string, { amount: Prisma.Decimal; subscriptions: number }>();
  for (const s of active) {
    const cur = mrr.get(s.plan.currency) ?? { amount: dec(0), subscriptions: 0 };
    mrr.set(s.plan.currency, {
      amount: cur.amount.plus(s.plan.monthlyPrice),
      subscriptions: cur.subscriptions + 1,
    });
  }
  return {
    from: r.fromKey,
    to: r.toKey,
    byMonth: byMonth.map((m) => ({ ...m, total: money(m.total) })),
    byPlan: byPlan
      .map((b) => ({
        plan: planById.get(b.planId) ?? { id: b.planId, code: '', name: '' },
        currency: b.currency,
        total: money(b._sum.amount),
        count: b._count._all,
      }))
      .sort(
        (a, b) => a.plan.name.localeCompare(b.plan.name) || a.currency.localeCompare(b.currency),
      ),
    totals: totals.map((t) => ({
      currency: t.currency,
      total: money(t._sum.amount),
      count: t._count._all,
    })),
    contractedMrr: [...mrr.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, v]) => ({
        currency,
        amount: money(v.amount),
        subscriptions: v.subscriptions,
      })),
  };
}

export const platformRevenueRouter = new PlatformRouter('/revenue', 'Revenue')
  .route({
    method: 'get',
    path: '/',
    summary: 'Revenue per month, per plan and in total, per currency (no conversion)',
    description: 'Defaults to the last 12 months. Months are calendar months in UTC.',
    permission: 'revenue.view',
    query: revenueQuerySchema,
    handler: async ({ req, operator, query }) => {
      const data = await revenueReport(query);
      await auditAggregateRead(operator, requestMeta(req), 'platform.revenue.viewed', query);
      return data;
    },
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Download revenue as CSV: the payments (default) or the monthly totals',
    permission: 'revenue.view',
    query: revenueQuerySchema.extend({ kind: z.enum(['payments', 'monthly']).default('payments') }),
    handler: async ({ req, res, operator, query }) => {
      // A bulk export of every workspace's payments: recorded like any privileged read.
      await operatorAudit(prisma, operator, requestMeta(req), 'platform.revenue.exported', {
        changes: { kind: query.kind, from: query.from ?? null, to: query.to ?? null },
      });
      if (query.kind === 'monthly') {
        const report = await revenueReport(query);
        sendCsv(
          res,
          `linenflow-revenue-monthly-${report.from}-${report.to}.csv`,
          ['Month', 'Currency', 'Total', 'Payments'],
          report.byMonth.map((m) => [m.month, m.currency, m.total, m.count]),
        );
        return;
      }
      const r = range(query);
      const rows = await prisma.subscriptionPayment.findMany({
        where: { voidedAt: null, paidAt: { gte: r.from, lt: r.end } },
        orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
        include: {
          tenant: { select: { name: true, slug: true } },
          plan: { select: { code: true } },
        },
        take: 50_000,
      });
      sendCsv(
        res,
        `linenflow-revenue-payments-${r.fromKey}-${r.toKey}.csv`,
        [
          'Paid at',
          'Workspace',
          'Address',
          'Plan',
          'Amount',
          'Currency',
          'Method',
          'Reference',
          'Period start',
          'Period end',
        ],
        rows.map((p) => [
          p.paidAt.toISOString(),
          p.tenant.name,
          p.tenant.slug,
          p.plan.code,
          money(p.amount),
          p.currency,
          p.method,
          p.reference,
          p.periodStart.toISOString().slice(0, 10),
          p.periodEnd.toISOString().slice(0, 10),
        ]),
      );
    },
  });
