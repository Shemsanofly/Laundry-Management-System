import { OPEN_STATUSES, ORDER_LANES } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import { addDays, localDate, parseDateOnly, zonedMidnight } from '../../lib/dates.js';
import { badRequest } from '../../lib/errors.js';
import { dec, money, ZERO } from '../../lib/money.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { orderSummaryInclude, toOrderSummary } from '../orders/orders.service.js';

/**
 * Dashboard figures and reports. Every figure is computed from stored records at request time;
 * nothing is estimated or cached. Branch-restricted users only see their branches.
 */

async function timezone(auth: AuthContext) {
  const s = await auth.db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  return s?.timezone ?? 'Africa/Dar_es_Salaam';
}

function orderScope(auth: AuthContext): Prisma.LaundryOrderWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}
function invoiceScope(auth: AuthContext): Prisma.InvoiceWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

type Money = { currency: string; amount: string };

function byCurrency(rows: { currency: string; amount: Prisma.Decimal.Value }[]): Money[] {
  const totals = new Map<string, Prisma.Decimal>();
  for (const r of rows)
    totals.set(r.currency, (totals.get(r.currency) ?? ZERO).plus(dec(r.amount)));
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amount: money(amount) }));
}

/** First day of the month containing a local date, as `yyyy-MM-01`. */
function monthStart(ymd: string) {
  return `${ymd.slice(0, 7)}-01`;
}

function shiftMonths(ymd: string, months: number) {
  const [y, m] = ymd.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 10);
}

export async function dashboard(auth: AuthContext) {
  const tz = await timezone(auth);
  const now = new Date();
  const today = localDate(now, tz);
  const dayStart = zonedMidnight(today, tz);
  const dayEnd = zonedMidnight(addDays(parseDateOnly(today), 1).toISOString().slice(0, 10), tz);
  const can = (p: Parameters<typeof auth.permissions.has>[0]) => auth.permissions.has(p);

  const ordersSection = can('orders.view')
    ? (async () => {
        const scope = orderScope(auth);
        const open = { ...scope, status: { in: [...OPEN_STATUSES] } };
        const [openCount, dueToday, overdue, onHold, createdToday, byStatus, recent] =
          await Promise.all([
            auth.db.laundryOrder.count({ where: open }),
            auth.db.laundryOrder.count({
              where: { ...open, dueAt: { gte: dayStart, lt: dayEnd } },
            }),
            auth.db.laundryOrder.count({ where: { ...open, dueAt: { lt: now } } }),
            auth.db.laundryOrder.count({ where: { ...scope, status: 'ON_HOLD' } }),
            auth.db.laundryOrder.count({
              where: { ...scope, createdAt: { gte: dayStart, lt: dayEnd } },
            }),
            auth.db.laundryOrder.groupBy({
              by: ['status'],
              where: open,
              _count: { _all: true },
            }),
            auth.db.laundryOrder.findMany({
              where: scope,
              include: orderSummaryInclude,
              orderBy: { createdAt: 'desc' },
              take: 8,
            }),
          ]);
        const counts = new Map(byStatus.map((s) => [s.status, s._count._all]));
        return {
          open: openCount,
          dueToday,
          overdue,
          onHold,
          createdToday,
          byLane: ORDER_LANES.filter((l) => l.key !== 'delivered').map((l) => ({
            lane: l.key,
            count: l.statuses.reduce((n, s) => n + (counts.get(s) ?? 0), 0),
          })),
          recent: recent.map(toOrderSummary),
        };
      })()
    : null;

  const logisticsSection = can('logistics.view')
    ? (async () => {
        const runScope = auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
        const todayDate = parseDateOnly(today);
        const [stops, inProgress] = await Promise.all([
          auth.db.deliveryStop.groupBy({
            by: ['type'],
            where: {
              run: { ...runScope, scheduledDate: todayDate, status: { not: 'CANCELLED' } },
            },
            _count: { _all: true },
          }),
          auth.db.deliveryRun.count({ where: { ...runScope, status: 'IN_PROGRESS' } }),
        ]);
        const n = (t: 'COLLECTION' | 'DELIVERY') =>
          stops.find((s) => s.type === t)?._count._all ?? 0;
        return {
          collectionsToday: n('COLLECTION'),
          deliveriesToday: n('DELIVERY'),
          runsInProgress: inProgress,
        };
      })()
    : null;

  const qualitySection = can('linen_tracking.view')
    ? auth.db.discrepancy
        .count({ where: { status: 'OPEN', order: orderScope(auth) } })
        .then((openDiscrepancies) => ({ openDiscrepancies }))
    : null;

  const financeSection = can('invoices.view')
    ? (async () => {
        const scope = invoiceScope(auth);
        const thisMonth = parseDateOnly(monthStart(today));
        const sixMonthsAgo = parseDateOnly(shiftMonths(monthStart(today), -5));
        const todayDate = parseDateOnly(today);
        const outstandingWhere = { ...scope, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } };
        // Aggregated in the database (per day and currency, or per currency), so the cost does
        // not grow with the number of invoices.
        const [issuedByDay, creditedByDay, open, overdueSums, payments] = await Promise.all([
          auth.db.invoice.groupBy({
            by: ['issueDate', 'currency'],
            where: {
              ...scope,
              status: { notIn: ['DRAFT', 'VOID'] },
              issueDate: { gte: sixMonthsAgo },
            },
            _sum: { total: true },
          }),
          // Credit notes count against the month they are issued in.
          auth.db.creditNote.groupBy({
            by: ['issueDate', 'currency'],
            where: {
              ...(scope as Prisma.CreditNoteWhereInput),
              status: 'ISSUED',
              issueDate: { gte: sixMonthsAgo },
            },
            _sum: { total: true },
          }),
          auth.db.invoice.groupBy({
            by: ['currency'],
            where: outstandingWhere as Prisma.InvoiceWhereInput,
            _sum: { total: true, amountPaid: true, amountCredited: true },
          }),
          auth.db.invoice.groupBy({
            by: ['currency'],
            where: {
              ...(outstandingWhere as Prisma.InvoiceWhereInput),
              dueDate: { lt: todayDate },
            },
            _sum: { total: true, amountPaid: true, amountCredited: true },
          }),
          can('payments.view')
            ? auth.db.payment.groupBy({
                by: ['currency'],
                where: {
                  status: 'RECORDED',
                  receivedAt: { gte: zonedMidnight(monthStart(today), tz) },
                },
                _sum: { amount: true },
              })
            : Promise.resolve([]),
        ]);
        // Invoiced amounts net of credit notes, by the day each document was issued.
        const issued = [
          ...issuedByDay.map((g) => ({
            issueDate: g.issueDate!,
            currency: g.currency,
            total: g._sum.total ?? ZERO,
          })),
          ...creditedByDay.map((g) => ({
            issueDate: g.issueDate,
            currency: g.currency,
            total: dec(g._sum.total ?? ZERO).negated(),
          })),
        ];
        const balance = (g: {
          currency: string;
          _sum: {
            total: Prisma.Decimal | null;
            amountPaid: Prisma.Decimal | null;
            amountCredited: Prisma.Decimal | null;
          };
        }) => ({
          currency: g.currency,
          amount: dec(g._sum.total ?? ZERO)
            .minus(g._sum.amountPaid ?? ZERO)
            .minus(g._sum.amountCredited ?? ZERO),
        });
        const months = Array.from({ length: 6 }, (_, i) =>
          shiftMonths(monthStart(today), i - 5).slice(0, 7),
        );
        const currencies = [...new Set(issued.map((i) => i.currency))].sort();
        const revenueByMonth = months.flatMap((month) =>
          (currencies.length ? currencies : ['TZS']).map((currency) => ({
            month,
            currency,
            amount: money(
              issued
                .filter(
                  (i) => i.currency === currency && i.issueDate.toISOString().startsWith(month),
                )
                .reduce((s, i) => s.plus(i.total), ZERO),
            ),
          })),
        );
        return {
          invoicedThisMonth: byCurrency(
            issued
              .filter((i) => i.issueDate >= thisMonth)
              .map((i) => ({ currency: i.currency, amount: i.total })),
          ),
          collectedThisMonth: byCurrency(
            payments.map((p) => ({ currency: p.currency, amount: p._sum.amount ?? ZERO })),
          ),
          outstanding: byCurrency(open.map(balance)),
          overdue: byCurrency(overdueSums.map(balance)),
          revenueByMonth,
        };
      })()
    : null;

  const throughputSection = can('orders.view') ? dailyThroughput(auth, tz, today, 14) : null;

  // The sections are independent: run their queries concurrently.
  const [orders, logistics, quality, finance, throughput] = await Promise.all([
    ordersSection,
    logisticsSection,
    qualitySection,
    financeSection,
    throughputSection,
  ]);

  return {
    generatedAt: now.toISOString(),
    orders,
    logistics,
    quality,
    finance,
    throughput,
  };
}

/** Orders received and delivered per local day for the `days` days ending on `lastDay`. */
async function dailyThroughput(auth: AuthContext, tz: string, lastDay: string, days: number) {
  const firstDay = addDays(parseDateOnly(lastDay), -(days - 1))
    .toISOString()
    .slice(0, 10);
  const from = zonedMidnight(firstDay, tz);
  const to = zonedMidnight(addDays(parseDateOnly(lastDay), 1).toISOString().slice(0, 10), tz);
  const rows = await auth.db.laundryOrder.findMany({
    where: {
      ...orderScope(auth),
      OR: [{ receivedAt: { gte: from, lt: to } }, { deliveredAt: { gte: from, lt: to } }],
    },
    select: { receivedAt: true, deliveredAt: true },
  });
  const series = Array.from({ length: days }, (_, i) => ({
    date: addDays(parseDateOnly(firstDay), i).toISOString().slice(0, 10),
    received: 0,
    delivered: 0,
  }));
  const index = new Map(series.map((s, i) => [s.date, i]));
  for (const r of rows) {
    if (r.receivedAt && r.receivedAt >= from && r.receivedAt < to) {
      series[index.get(localDate(r.receivedAt, tz))!]!.received += 1;
    }
    if (r.deliveredAt && r.deliveredAt >= from && r.deliveredAt < to) {
      series[index.get(localDate(r.deliveredAt, tz))!]!.delivered += 1;
    }
  }
  return series;
}

// ── Reports ────────────────────────────────────────────────────────────────

export interface Period {
  from: string;
  to: string;
}

const MAX_RANGE_DAYS = 366;

function checkPeriod(p: Period) {
  if (p.from > p.to) throw badRequest('The start date must be on or before the end date');
  const days = (parseDateOnly(p.to).getTime() - parseDateOnly(p.from).getTime()) / 86_400_000;
  if (days > MAX_RANGE_DAYS) throw badRequest('Choose a period of at most one year');
}

async function instants(auth: AuthContext, p: Period) {
  const tz = await timezone(auth);
  return {
    tz,
    start: zonedMidnight(p.from, tz),
    end: zonedMidnight(addDays(parseDateOnly(p.to), 1).toISOString().slice(0, 10), tz),
  };
}

const ref = { select: { id: true, code: true, name: true } } as const;

export async function salesReport(auth: AuthContext, p: Period) {
  checkPeriod(p);
  // Aggregated in the database: one row per customer and currency, whatever the volume.
  const sums = await auth.db.invoice.groupBy({
    by: ['customerId', 'currency'],
    where: {
      ...invoiceScope(auth),
      status: { notIn: ['DRAFT', 'VOID'] },
      issueDate: { gte: parseDateOnly(p.from), lte: parseDateOnly(p.to) },
    },
    _count: { _all: true },
    _sum: { total: true, amountPaid: true, amountCredited: true },
  });
  const customers = await customerRefs(
    auth,
    sums.map((g) => g.customerId),
  );
  const rows = sums
    .map((g) => {
      const invoiced = dec(g._sum.total ?? ZERO);
      const credited = dec(g._sum.amountCredited ?? ZERO);
      const paid = dec(g._sum.amountPaid ?? ZERO);
      return { g, invoiced, credited, paid };
    })
    .sort((a, b) => b.invoiced.comparedTo(a.invoiced))
    .map(({ g, invoiced, credited, paid }) => ({
      customer: customers.get(g.customerId)!,
      currency: g.currency,
      invoiceCount: g._count._all,
      invoiced: money(invoiced),
      credited: money(credited),
      paid: money(paid),
      outstanding: money(invoiced.minus(credited).minus(paid)),
    }));
  const totals = [...new Set(rows.map((r) => r.currency))].sort().map((currency) => {
    const of = rows.filter((r) => r.currency === currency);
    const s = (k: 'invoiced' | 'credited' | 'paid' | 'outstanding') =>
      money(of.reduce((t, r) => t.plus(r[k]), ZERO));
    return {
      currency,
      invoiced: s('invoiced'),
      credited: s('credited'),
      paid: s('paid'),
      outstanding: s('outstanding'),
    };
  });
  return { from: p.from, to: p.to, rows, totals };
}

async function customerRefs(auth: AuthContext, ids: string[]) {
  const list = await auth.db.customer.findMany({
    where: { id: { in: [...new Set(ids)] } },
    ...ref,
  });
  return new Map(list.map((c) => [c.id, c]));
}

export async function agingReport(auth: AuthContext, asOf: string) {
  const asOfDate = parseDateOnly(asOf);
  const invoices = await auth.db.invoice.findMany({
    where: {
      ...invoiceScope(auth),
      status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
      issueDate: { lte: asOfDate },
    },
    select: {
      customerId: true,
      currency: true,
      dueDate: true,
      total: true,
      amountPaid: true,
      amountCredited: true,
    },
  });
  const customers = await customerRefs(
    auth,
    invoices.map((i) => i.customerId),
  );
  type Bucket = 'current' | 'days1to30' | 'days31to60' | 'days61to90' | 'over90';
  const groups = new Map<
    string,
    { customer: { id: string; code: string; name: string }; currency: string } & Record<
      Bucket,
      Prisma.Decimal
    >
  >();
  for (const i of invoices) {
    const balance = dec(i.total).minus(i.amountPaid).minus(i.amountCredited);
    if (balance.lessThanOrEqualTo(0)) continue;
    const late = i.dueDate
      ? Math.floor((asOfDate.getTime() - i.dueDate.getTime()) / 86_400_000)
      : 0;
    const bucket: Bucket =
      late <= 0
        ? 'current'
        : late <= 30
          ? 'days1to30'
          : late <= 60
            ? 'days31to60'
            : late <= 90
              ? 'days61to90'
              : 'over90';
    const key = `${i.customerId}:${i.currency}`;
    const g = groups.get(key) ?? {
      customer: customers.get(i.customerId)!,
      currency: i.currency,
      current: ZERO,
      days1to30: ZERO,
      days31to60: ZERO,
      days61to90: ZERO,
      over90: ZERO,
    };
    g[bucket] = g[bucket].plus(balance);
    groups.set(key, g);
  }
  const rows = [...groups.values()]
    .map((g) => {
      const total = g.current
        .plus(g.days1to30)
        .plus(g.days31to60)
        .plus(g.days61to90)
        .plus(g.over90);
      return {
        customer: g.customer,
        currency: g.currency,
        current: money(g.current),
        days1to30: money(g.days1to30),
        days31to60: money(g.days31to60),
        days61to90: money(g.days61to90),
        over90: money(g.over90),
        total: money(total),
        _sort: total,
      };
    })
    .sort((a, b) => b._sort.comparedTo(a._sort))
    .map(({ _sort, ...r }) => r);
  return { asOf, rows };
}

export async function productionReport(auth: AuthContext, p: Period) {
  checkPeriod(p);
  const { tz, start, end } = await instants(auth, p);
  const scope = orderScope(auth);
  const [created, received, delivered] = await Promise.all([
    auth.db.laundryOrder.count({ where: { ...scope, createdAt: { gte: start, lt: end } } }),
    auth.db.laundryOrder.findMany({
      where: { ...scope, receivedAt: { gte: start, lt: end } },
      select: {
        id: true,
        items: {
          select: {
            qtyReceived: true,
            weightKg: true,
            service: ref,
          },
        },
      },
    }),
    auth.db.laundryOrder.findMany({
      where: { ...scope, deliveredAt: { gte: start, lt: end } },
      select: {
        receivedAt: true,
        deliveredAt: true,
        dueAt: true,
        items: { select: { qtyDelivered: true } },
      },
    }),
  ]);
  const services = new Map<
    string,
    {
      service: { id: string; code: string; name: string };
      pieces: number;
      weight: Prisma.Decimal;
      orders: Set<string>;
    }
  >();
  let piecesReceived = 0;
  for (const o of received) {
    for (const i of o.items) {
      piecesReceived += i.qtyReceived ?? 0;
      const s = services.get(i.service.id) ?? {
        service: i.service,
        pieces: 0,
        weight: ZERO,
        orders: new Set<string>(),
      };
      s.pieces += i.qtyReceived ?? 0;
      s.weight = s.weight.plus(dec(i.weightKg));
      s.orders.add(o.id);
      services.set(i.service.id, s);
    }
  }
  const piecesDelivered = delivered.reduce(
    (n, o) => n + o.items.reduce((m, i) => m + (i.qtyDelivered ?? 0), 0),
    0,
  );
  const turnarounds = delivered
    .filter((o) => o.receivedAt && o.deliveredAt)
    .map((o) => (o.deliveredAt!.getTime() - o.receivedAt!.getTime()) / 3_600_000);
  const withDue = delivered.filter((o) => o.dueAt && o.deliveredAt);
  const onTime = withDue.filter((o) => o.deliveredAt! <= o.dueAt!).length;

  const days =
    Math.round((parseDateOnly(p.to).getTime() - parseDateOnly(p.from).getTime()) / 86_400_000) + 1;
  const byDay = await dailyThroughput(auth, tz, p.to, days);

  return {
    from: p.from,
    to: p.to,
    ordersCreated: created,
    ordersDelivered: delivered.length,
    piecesReceived,
    piecesDelivered,
    averageTurnaroundHours: turnarounds.length
      ? Math.round((turnarounds.reduce((a, b) => a + b, 0) / turnarounds.length) * 10) / 10
      : null,
    onTimeRatePct: withDue.length ? Math.round((onTime / withDue.length) * 1000) / 10 : null,
    byService: [...services.values()]
      .sort((a, b) => b.pieces - a.pieces)
      .map((s) => ({
        service: s.service,
        pieces: s.pieces,
        weightKg: s.weight.toFixed(3),
        orders: s.orders.size,
      })),
    byDay,
  };
}

export async function lossReport(auth: AuthContext, p: Period) {
  checkPeriod(p);
  const { start, end } = await instants(auth, p);
  const orders = await auth.db.laundryOrder.findMany({
    where: { ...orderScope(auth), receivedAt: { gte: start, lt: end } },
    select: {
      customer: ref,
      items: { select: { qtyReceived: true } },
      discrepancies: { where: { type: { not: 'EXCESS' } }, select: { type: true, quantity: true } },
    },
  });
  const groups = new Map<
    string,
    {
      customer: { id: string; code: string; name: string };
      received: number;
      SHORTAGE: number;
      DAMAGED: number;
      STAINED: number;
      LOST: number;
    }
  >();
  for (const o of orders) {
    const g = groups.get(o.customer.id) ?? {
      customer: o.customer,
      received: 0,
      SHORTAGE: 0,
      DAMAGED: 0,
      STAINED: 0,
      LOST: 0,
    };
    g.received += o.items.reduce((n, i) => n + (i.qtyReceived ?? 0), 0);
    for (const d of o.discrepancies) {
      if (d.type !== 'EXCESS') g[d.type] += d.quantity;
    }
    groups.set(o.customer.id, g);
  }
  const contracts = await auth.db.contract.findMany({
    where: { customerId: { in: [...groups.keys()] }, status: 'ACTIVE' },
    select: { customerId: true, maxLossRatePct: true },
  });
  const limit = new Map(contracts.map((c) => [c.customerId, dec(c.maxLossRatePct)]));
  const rows = [...groups.values()]
    .map((g) => {
      // Stained linen is returned to the customer, so it is not counted as lost.
      const lostPieces = g.SHORTAGE + g.DAMAGED + g.LOST;
      const rate = g.received ? Math.round((lostPieces / g.received) * 10_000) / 100 : null;
      const max = limit.get(g.customer.id) ?? null;
      return {
        customer: g.customer,
        piecesReceived: g.received,
        shortage: g.SHORTAGE,
        damaged: g.DAMAGED,
        stained: g.STAINED,
        lost: g.LOST,
        lossRatePct: rate,
        contractMaxLossRatePct: max ? money(max) : null,
        overThreshold: rate !== null && max !== null && rate > max.toNumber(),
      };
    })
    .sort((a, b) => (b.lossRatePct ?? 0) - (a.lossRatePct ?? 0));
  return { from: p.from, to: p.to, rows };
}
