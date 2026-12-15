/**
 * Batch costing, cost per kilogram and customer profitability (Phase 3).
 *
 * Figures are computed from stored records at request time. Each cost component carries its basis
 * (see packages/shared/src/costing.ts) so reports never present an estimate as a measurement:
 * recorded amounts are MEASURED, measured quantities × configured rates are CALCULATED, figures
 * from equipment ratings are ESTIMATED, and components with no data are MISSING (left out).
 */
import type {
  BatchCostDetailDto,
  BatchCostDto,
  CostBasis,
  CostComponentDto,
  CostComponentKey,
  CostPerKgDto,
  CostSource,
  CustomerProfitabilityDto,
} from '@linenflow/shared';
import { Prisma, type ExpenseCategory, type UtilityType } from '@prisma/client';
import { requireBranch } from '../../lib/branch-access.js';
import { addDays, formatDateOnly, parseDateOnly, zonedMidnight } from '../../lib/dates.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { dec, money, round2, ZERO } from '../../lib/money.js';
import { pageArgs } from '../../lib/pagination.js';
import type { AuthContext } from '../../middleware/authenticate.js';

type D = Prisma.Decimal;
const MAX_RANGE_DAYS = 366;

export interface CostingQuery {
  from: string;
  to: string;
  branchId?: string;
}

// ── Period and scope ─────────────────────────────────────────────────────────

interface Ctx {
  from: string;
  to: string;
  start: Date;
  end: Date;
  /** Branches in scope; null = every branch of the workspace. */
  branchIds: string[] | null;
  branch: { id: string; code: string; name: string } | null;
  electricityTariff: D | null;
  waterTariff: D | null;
}

async function context(auth: AuthContext, q: CostingQuery): Promise<Ctx> {
  if (q.from > q.to) throw badRequest('The start date must be on or before the end date');
  const days = (parseDateOnly(q.to).getTime() - parseDateOnly(q.from).getTime()) / 86_400_000;
  if (days > MAX_RANGE_DAYS) throw badRequest('Choose a period of at most one year');
  const settings = await auth.db.tenantSettings.findFirst({ where: {} });
  const tz = settings?.timezone ?? 'Africa/Dar_es_Salaam';
  const branch = q.branchId ? await requireBranch(auth, q.branchId, { active: false }) : null;
  return {
    from: q.from,
    to: q.to,
    start: zonedMidnight(q.from, tz),
    end: zonedMidnight(formatDateOnly(addDays(parseDateOnly(q.to), 1)), tz),
    branchIds: branch ? [branch.id] : auth.allBranches ? null : auth.branchIds,
    branch: branch ? { id: branch.id, code: branch.code, name: branch.name } : null,
    electricityTariff: settings?.electricityTariffPerKwh ?? null,
    waterTariff: settings?.waterTariffPerM3 ?? null,
  };
}

function inScope(ids: string[] | null) {
  return ids ? { branchId: { in: ids } } : {};
}

const dateRange = (c: Ctx) => ({ gte: parseDateOnly(c.from), lte: parseDateOnly(c.to) });

// ── Components ──────────────────────────────────────────────────────────────

const UNIT: Partial<Record<CostComponentKey, CostComponentDto['unit']>> = {
  ELECTRICITY: 'kWh',
  WATER: 'm3',
  LABOUR: 'h',
};

function component(
  key: CostComponentKey,
  basis: CostBasis,
  source: CostSource,
  amount: D | null,
  opts: { quantity?: D | null; allocated?: D | null; rateMissing?: boolean; places?: number } = {},
): CostComponentDto {
  const quantity = opts.quantity ?? null;
  return {
    key,
    amount: amount === null ? null : money(amount),
    basis: amount === null ? 'MISSING' : basis,
    source,
    quantity: quantity === null ? null : quantity.toFixed(opts.places ?? 2),
    unit: quantity === null ? null : (UNIT[key] ?? null),
    allocatedAmount: opts.allocated && !opts.allocated.isZero() ? money(opts.allocated) : null,
    rateMissing: opts.rateMissing ?? false,
  };
}

const missing = (key: CostComponentKey) => component(key, 'MISSING', 'NONE', null);

/** A quantity costed at a rate; without a rate the component stays MISSING but keeps the quantity. */
function priced(
  key: CostComponentKey,
  basis: CostBasis,
  source: CostSource,
  quantity: D,
  rate: D | null,
  places = 2,
) {
  return component(key, basis, source, rate ? round2(quantity.times(rate)) : null, {
    quantity,
    rateMissing: !rate,
    places,
  });
}

function summarise(components: CostComponentDto[]) {
  const by = { measured: ZERO, calculated: ZERO, estimated: ZERO, allocated: ZERO };
  let total = ZERO;
  for (const c of components) {
    if (c.amount === null) continue;
    const amount = dec(c.amount);
    const allocated = dec(c.allocatedAmount);
    total = total.plus(amount);
    by.allocated = by.allocated.plus(allocated);
    const own = amount.minus(allocated);
    if (c.basis === 'MEASURED') by.measured = by.measured.plus(own);
    else if (c.basis === 'CALCULATED') by.calculated = by.calculated.plus(own);
    else if (c.basis === 'ESTIMATED') by.estimated = by.estimated.plus(own);
    else if (c.basis === 'ALLOCATED') by.allocated = by.allocated.plus(own);
  }
  return {
    total,
    by,
    byBasis: {
      measured: money(by.measured),
      calculated: money(by.calculated),
      estimated: money(by.estimated),
      allocated: money(by.allocated),
    },
  };
}

const perKg = (amount: D, kg: D) => (kg.gt(0) ? money(amount.dividedBy(kg)) : null);

// ── Batch costing ───────────────────────────────────────────────────────────

const batchInclude = {
  branch: { select: { id: true, code: true, name: true } },
  machine: {
    select: { id: true, code: true, name: true, powerKw: true, waterLitresPerCycle: true },
  },
} satisfies Prisma.ProductionBatchInclude;
type BatchRow = Prisma.ProductionBatchGetPayload<{ include: typeof batchInclude }>;

interface Chemicals {
  total: D;
  count: number;
}

function runHours(b: { startedAt: Date | null; completedAt: Date | null }): D | null {
  if (!b.startedAt || !b.completedAt) return null;
  return dec(Math.max(0, b.completedAt.getTime() - b.startedAt.getTime())).dividedBy(3_600_000);
}

/** Electricity of one batch in kWh: its own meter when read, else rated power × run time. */
function batchKwh(b: BatchRow): { kwh: D; measured: boolean } | null {
  if (b.energyKwh !== null) return { kwh: dec(b.energyKwh), measured: true };
  const hours = runHours(b);
  if (b.machine?.powerKw && hours)
    return { kwh: dec(b.machine.powerKw).times(hours), measured: false };
  return null;
}

/** Water of one batch in m³: its own meter when read, else the machine's litres per cycle. */
function batchM3(b: BatchRow): { m3: D; measured: boolean } | null {
  if (b.waterLitres !== null) return { m3: dec(b.waterLitres).dividedBy(1000), measured: true };
  if (b.machine?.waterLitresPerCycle)
    return { m3: dec(b.machine.waterLitresPerCycle).dividedBy(1000), measured: false };
  return null;
}

function costBatch(
  b: BatchRow,
  chem: Chemicals | undefined,
  c: Pick<Ctx, 'electricityTariff' | 'waterTariff'>,
) {
  const components: CostComponentDto[] = [];
  components.push(
    chem && chem.count > 0
      ? component('CHEMICALS', 'MEASURED', 'STOCK_LEDGER', round2(chem.total))
      : missing('CHEMICALS'),
  );
  const e = batchKwh(b);
  components.push(
    e
      ? priced(
          'ELECTRICITY',
          e.measured ? 'CALCULATED' : 'ESTIMATED',
          e.measured ? 'BATCH_METERS' : 'MACHINE_RATINGS',
          e.kwh,
          c.electricityTariff,
        )
      : missing('ELECTRICITY'),
  );
  const w = batchM3(b);
  components.push(
    w
      ? priced(
          'WATER',
          w.measured ? 'CALCULATED' : 'ESTIMATED',
          w.measured ? 'BATCH_METERS' : 'MACHINE_RATINGS',
          w.m3,
          c.waterTariff,
          3,
        )
      : missing('WATER'),
  );
  const s = summarise(components);
  const weight = b.weightKg === null ? null : dec(b.weightKg);
  const hours = runHours(b);
  const dto: BatchCostDto = {
    batch: {
      id: b.id,
      batchNumber: b.batchNumber,
      stage: b.stage,
      isRewash: b.isRewash,
      branch: b.branch,
      machine: b.machine ? { id: b.machine.id, code: b.machine.code, name: b.machine.name } : null,
      startedAt: b.startedAt?.toISOString() ?? null,
      completedAt: b.completedAt?.toISOString() ?? null,
      durationMinutes: hours ? Math.round(hours.times(60).toNumber()) : null,
    },
    weightKg: weight === null ? null : weight.toFixed(2),
    components,
    totalCost: money(s.total),
    costPerKg: weight ? perKg(s.total, weight) : null,
    byBasis: s.byBasis,
  };
  return { dto, total: s.total, by: s.by };
}

async function chemicalsByBatch(auth: AuthContext, batchIds: string[]) {
  const map = new Map<string, Chemicals>();
  if (!batchIds.length) return map;
  const rows = await auth.db.stockMovement.groupBy({
    by: ['batchId'],
    where: { batchId: { in: batchIds }, type: 'CONSUMPTION' },
    _sum: { totalCost: true },
    _count: { _all: true },
  });
  for (const r of rows) {
    if (!r.batchId) continue;
    // Consumption is stored as negative stock value; the cost is its opposite.
    map.set(r.batchId, { total: dec(r._sum.totalCost).negated(), count: r._count._all });
  }
  return map;
}

async function completedBatches(
  auth: AuthContext,
  c: Ctx,
  extra: Prisma.ProductionBatchWhereInput = {},
) {
  return auth.db.productionBatch.findMany({
    where: {
      status: 'COMPLETED',
      completedAt: { gte: c.start, lt: c.end },
      ...inScope(c.branchIds),
      ...extra,
    },
    include: batchInclude,
    orderBy: [{ completedAt: 'desc' }, { batchNumber: 'desc' }],
  });
}

export async function listBatchCosts(
  auth: AuthContext,
  q: CostingQuery & { stage?: 'WASH' | 'DRY' | 'IRON'; page: number; pageSize: number },
) {
  const c = await context(auth, q);
  const batches = await completedBatches(auth, c, q.stage ? { stage: q.stage } : {});
  const chem = await chemicalsByBatch(
    auth,
    batches.map((b) => b.id),
  );
  const costed = batches.map((b) => costBatch(b, chem.get(b.id), c));
  let weight = ZERO;
  let weighedCost = ZERO;
  let total = ZERO;
  const by = { measured: ZERO, calculated: ZERO, estimated: ZERO, allocated: ZERO };
  for (const [i, x] of costed.entries()) {
    total = total.plus(x.total);
    for (const k of Object.keys(by) as (keyof typeof by)[]) by[k] = by[k].plus(x.by[k]);
    const w = batches[i]!.weightKg;
    if (w !== null && dec(w).gt(0)) {
      weight = weight.plus(w);
      weighedCost = weighedCost.plus(x.total);
    }
  }
  const { skip, take } = pageArgs(q.page, q.pageSize);
  return {
    data: costed.slice(skip, skip + take).map((x) => x.dto),
    meta: {
      page: q.page,
      pageSize: q.pageSize,
      total: batches.length,
      totalPages: Math.max(1, Math.ceil(batches.length / q.pageSize)),
    },
    totals: {
      batches: batches.length,
      weightKg: weight.toFixed(2),
      totalCost: money(total),
      costPerKg: perKg(weighedCost, weight),
      byBasis: {
        measured: money(by.measured),
        calculated: money(by.calculated),
        estimated: money(by.estimated),
        allocated: money(by.allocated),
      },
    },
  };
}

// ── Order shares ────────────────────────────────────────────────────────────

const shareInclude = {
  orders: {
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          customer: { select: { id: true, code: true, name: true } },
          items: {
            select: {
              unit: true,
              qtyExpected: true,
              qtyCollected: true,
              qtyReceived: true,
              weightKg: true,
              linenCategory: { select: { standardWeightKg: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ProductionBatchInclude;
type ShareLink = Prisma.ProductionBatchGetPayload<{
  include: typeof shareInclude;
}>['orders'][number];

/** Estimated linen weight of an order: weighed kg items plus pieces × standard weight. */
function estimatedOrderKg(items: ShareLink['order']['items']): D {
  return items.reduce<D>((acc, i) => {
    if (i.unit === 'KG') return acc.plus(dec(i.weightKg));
    const pieces = i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected;
    return acc.plus(dec(pieces).times(dec(i.linenCategory.standardWeightKg)));
  }, ZERO);
}

type ShareBasis = 'WEIGHED' | 'ESTIMATED_WEIGHT' | 'EQUAL';

/** How a batch is shared among its orders: weighed shares, else estimated weight, else equally. */
export function orderShares(
  links: ShareLink[],
): { link: ShareLink; share: D; basis: ShareBasis }[] {
  if (!links.length) return [];
  if (links.every((l) => l.weightKg !== null && dec(l.weightKg).gt(0))) {
    const total = links.reduce<D>((a, l) => a.plus(dec(l.weightKg)), ZERO);
    return links.map((l) => ({
      link: l,
      share: dec(l.weightKg).dividedBy(total),
      basis: 'WEIGHED',
    }));
  }
  const est = links.map((l) => estimatedOrderKg(l.order.items));
  const total = est.reduce<D>((a, v) => a.plus(v), ZERO);
  if (total.gt(0)) {
    return links.map((l, i) => ({
      link: l,
      share: est[i]!.dividedBy(total),
      basis: 'ESTIMATED_WEIGHT',
    }));
  }
  return links.map((l) => ({ link: l, share: dec(1).dividedBy(links.length), basis: 'EQUAL' }));
}

export async function getBatchCost(auth: AuthContext, id: string): Promise<BatchCostDetailDto> {
  const b = await auth.db.productionBatch.findFirst({
    where: { id, ...inScope(auth.allBranches ? null : auth.branchIds) },
    include: { ...batchInclude, ...shareInclude },
  });
  if (!b || b.status === 'CANCELLED') throw notFound('Batch');
  const settings = await auth.db.tenantSettings.findFirst({ where: {} });
  const chem = await chemicalsByBatch(auth, [b.id]);
  const costed = costBatch(b, chem.get(b.id), {
    electricityTariff: settings?.electricityTariffPerKwh ?? null,
    waterTariff: settings?.waterTariffPerM3 ?? null,
  });
  const movements = await auth.db.stockMovement.findMany({
    where: { batchId: b.id, type: 'CONSUMPTION' },
    include: { item: { select: { id: true, sku: true, name: true, unit: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return {
    ...costed.dto,
    consumption: movements.map((m) => ({
      item: { id: m.item.id, sku: m.item.sku, name: m.item.name },
      quantity: dec(m.quantity).negated().toFixed(3),
      unit: m.item.unit,
      unitCost: dec(m.unitCost).toFixed(4),
      totalCost: money(dec(m.totalCost).negated()),
    })),
    orders: orderShares(b.orders).map(({ link, share, basis }) => ({
      order: { id: link.order.id, orderNumber: link.order.orderNumber },
      customer: link.order.customer,
      share: share.toFixed(4),
      shareBasis: basis,
      weightKg: link.weightKg === null ? null : dec(link.weightKg).toFixed(2),
      cost: money(costed.total.times(share)),
    })),
  };
}

// ── Cost per kilogram ───────────────────────────────────────────────────────

const OVERHEAD_CATEGORIES: ExpenseCategory[] = ['RENT', 'FUEL', 'TRANSPORT', 'SUPPLIES', 'OTHER'];

interface ExpenseTotals {
  /** Expenses of the branches in scope (or all, when unscoped) plus the allocated shared part. */
  amount: D;
  allocated: D;
  count: number;
}

async function washedKg(auth: AuthContext, c: Ctx, branchIds: string[] | null) {
  const agg = await auth.db.productionBatch.aggregate({
    where: {
      stage: 'WASH',
      status: 'COMPLETED',
      completedAt: { gte: c.start, lt: c.end },
      ...inScope(branchIds),
    },
    _sum: { weightKg: true },
    _count: { _all: true },
  });
  return { kg: dec(agg._sum.weightKg), batches: agg._count._all };
}

async function expenseTotals(auth: AuthContext, c: Ctx, sharedFraction: D) {
  const rows = await auth.db.expense.findMany({
    where: {
      status: 'APPROVED',
      expenseDate: dateRange(c),
      ...(c.branchIds ? { OR: [{ branchId: { in: c.branchIds } }, { branchId: null }] } : {}),
    },
    select: { category: true, amount: true, branchId: true },
  });
  const totals = new Map<ExpenseCategory, ExpenseTotals>();
  for (const r of rows) {
    const t = totals.get(r.category) ?? { amount: ZERO, allocated: ZERO, count: 0 };
    if (r.branchId === null && c.branchIds) {
      const part = dec(r.amount).times(sharedFraction);
      t.amount = t.amount.plus(part);
      t.allocated = t.allocated.plus(part);
    } else {
      t.amount = t.amount.plus(r.amount);
    }
    t.count += 1;
    totals.set(r.category, t);
  }
  const pending = await auth.db.expense.count({
    where: {
      status: 'PENDING',
      expenseDate: dateRange(c),
      ...(c.branchIds ? { OR: [{ branchId: { in: c.branchIds } }, { branchId: null }] } : {}),
    },
  });
  const of = (cats: ExpenseCategory[]) =>
    cats.reduce<ExpenseTotals>(
      (acc, k) => {
        const t = totals.get(k);
        return t
          ? {
              amount: acc.amount.plus(t.amount),
              allocated: acc.allocated.plus(t.allocated),
              count: acc.count + t.count,
            }
          : acc;
      },
      { amount: ZERO, allocated: ZERO, count: 0 },
    );
  return { of, pending };
}

/** Metered consumption in the period: each reading dated in the period minus the reading before it. */
async function meteredConsumption(auth: AuthContext, c: Ctx, type: UtilityType): Promise<D | null> {
  const readings = await auth.db.utilityReading.findMany({
    where: { type, readingDate: { lte: parseDateOnly(c.to) }, ...inScope(c.branchIds) },
    orderBy: [{ branchId: 'asc' }, { readingDate: 'asc' }],
    select: { branchId: true, readingDate: true, meterValue: true },
  });
  const from = parseDateOnly(c.from);
  let total: D | null = null;
  for (let i = 1; i < readings.length; i++) {
    const r = readings[i]!;
    const prev = readings[i - 1]!;
    if (prev.branchId !== r.branchId || r.readingDate < from) continue;
    total = (total ?? ZERO).plus(dec(r.meterValue).minus(prev.meterValue));
  }
  return total;
}

function utilityComponent(
  key: 'ELECTRICITY' | 'WATER',
  bills: ExpenseTotals,
  metered: D | null,
  batches: BatchRow[],
  rate: D | null,
): CostComponentDto {
  if (bills.count > 0) {
    return component(key, 'MEASURED', 'EXPENSES', round2(bills.amount), {
      allocated: bills.allocated,
    });
  }
  const places = key === 'WATER' ? 3 : 2;
  if (metered !== null) return priced(key, 'CALCULATED', 'METER_READINGS', metered, rate, places);
  let quantity = ZERO;
  let any = false;
  let estimated = false;
  for (const b of batches) {
    const v =
      key === 'ELECTRICITY'
        ? (() => {
            const e = batchKwh(b);
            return e && { q: e.kwh, measured: e.measured };
          })()
        : (() => {
            const w = batchM3(b);
            return w && { q: w.m3, measured: w.measured };
          })();
    if (!v) continue;
    any = true;
    quantity = quantity.plus(v.q);
    if (!v.measured) estimated = true;
  }
  if (!any) return missing(key);
  return priced(
    key,
    estimated ? 'ESTIMATED' : 'CALCULATED',
    estimated ? 'MACHINE_RATINGS' : 'BATCH_METERS',
    quantity,
    rate,
    places,
  );
}

async function labourComponent(auth: AuthContext, c: Ctx, salaries: ExpenseTotals) {
  if (salaries.count > 0) {
    return component('LABOUR', 'MEASURED', 'EXPENSES', round2(salaries.amount), {
      allocated: salaries.allocated,
    });
  }
  const records = await auth.db.attendanceRecord.findMany({
    where: {
      clockInAt: { gte: c.start, lt: c.end },
      clockOutAt: { not: null },
      ...inScope(c.branchIds),
    },
    select: { clockInAt: true, clockOutAt: true, employee: { select: { hourlyCost: true } } },
  });
  if (!records.length) return missing('LABOUR');
  let hours = ZERO;
  let cost = ZERO;
  let unrated = false;
  for (const r of records) {
    const h = dec(r.clockOutAt!.getTime() - r.clockInAt.getTime()).dividedBy(3_600_000);
    hours = hours.plus(h);
    if (r.employee.hourlyCost === null) unrated = true;
    else cost = cost.plus(h.times(r.employee.hourlyCost));
  }
  if (cost.isZero()) {
    return component('LABOUR', 'MISSING', 'ATTENDANCE', null, {
      quantity: hours,
      rateMissing: true,
    });
  }
  return component('LABOUR', 'CALCULATED', 'ATTENDANCE', round2(cost), {
    quantity: hours,
    rateMissing: unrated,
  });
}

async function invoicedRevenue(auth: AuthContext, c: Ctx) {
  const invoices = await auth.db.invoice.findMany({
    where: {
      status: { notIn: ['DRAFT', 'VOID'] },
      issueDate: dateRange(c),
      ...inScope(c.branchIds),
    },
    select: { customerId: true, currency: true, subtotal: true },
  });
  const byCustomer = new Map<string, D>();
  let total = ZERO;
  let other = 0;
  for (const i of invoices) {
    if (i.currency !== 'TZS') {
      other += 1;
      continue;
    }
    total = total.plus(i.subtotal);
    byCustomer.set(i.customerId, (byCustomer.get(i.customerId) ?? ZERO).plus(i.subtotal));
  }
  // Credit notes issued in the period reduce revenue (before VAT, like the invoices).
  const credits = await auth.db.creditNote.findMany({
    where: { status: 'ISSUED', issueDate: dateRange(c), currency: 'TZS', ...inScope(c.branchIds) },
    select: { customerId: true, subtotal: true },
  });
  for (const n of credits) {
    total = total.minus(n.subtotal);
    byCustomer.set(n.customerId, (byCustomer.get(n.customerId) ?? ZERO).minus(n.subtotal));
  }
  return { total, byCustomer, other };
}

async function periodCosts(auth: AuthContext, c: Ctx) {
  const scoped = await washedKg(auth, c, c.branchIds);
  // Workspace-wide expenses (no branch) are shared among branches by their washed kg.
  let sharedFraction = dec(1);
  if (c.branchIds) {
    const all = await washedKg(auth, c, null);
    sharedFraction = all.kg.gt(0) ? scoped.kg.dividedBy(all.kg) : ZERO;
  }
  const expenses = await expenseTotals(auth, c, sharedFraction);
  const batches = await completedBatches(auth, c);

  const chem = await auth.db.stockMovement.aggregate({
    where: { type: 'CONSUMPTION', createdAt: { gte: c.start, lt: c.end }, ...inScope(c.branchIds) },
    _sum: { totalCost: true },
    _count: { _all: true },
  });
  const components: CostComponentDto[] = [
    chem._count._all > 0
      ? component(
          'CHEMICALS',
          'MEASURED',
          'STOCK_LEDGER',
          round2(dec(chem._sum.totalCost).negated()),
        )
      : missing('CHEMICALS'),
    utilityComponent(
      'ELECTRICITY',
      expenses.of(['ELECTRICITY']),
      await meteredConsumption(auth, c, 'ELECTRICITY'),
      batches,
      c.electricityTariff,
    ),
    utilityComponent(
      'WATER',
      expenses.of(['WATER']),
      await meteredConsumption(auth, c, 'WATER'),
      batches.filter((b) => b.stage === 'WASH'),
      c.waterTariff,
    ),
    await labourComponent(auth, c, expenses.of(['SALARIES'])),
  ];
  for (const [key, cats] of [
    ['MAINTENANCE', ['MAINTENANCE']],
    ['OVERHEADS', OVERHEAD_CATEGORIES],
  ] as const) {
    const t = expenses.of([...cats]);
    components.push(
      t.count > 0
        ? component(key, 'MEASURED', 'EXPENSES', round2(t.amount), { allocated: t.allocated })
        : missing(key),
    );
  }
  return {
    kg: scoped.kg,
    washBatches: scoped.batches,
    components,
    batches,
    pending: expenses.pending,
  };
}

export async function costPerKg(auth: AuthContext, q: CostingQuery): Promise<CostPerKgDto> {
  const c = await context(auth, q);
  const p = await periodCosts(auth, c);
  const s = summarise(p.components);
  const revenue = await invoicedRevenue(auth, c);
  const kg = p.kg;
  return {
    from: c.from,
    to: c.to,
    branch: c.branch,
    kgProcessed: kg.toFixed(2),
    washBatches: p.washBatches,
    components: p.components,
    totalCost: money(s.total),
    costPerKg: perKg(s.total, kg),
    byBasis: s.byBasis,
    measuredPercent: s.total.gt(0) ? s.by.measured.dividedBy(s.total).times(100).toFixed(1) : null,
    revenue: money(revenue.total),
    revenuePerKg: perKg(revenue.total, kg),
    marginPerKg: kg.gt(0) ? money(revenue.total.minus(s.total).dividedBy(kg)) : null,
    otherCurrencyInvoices: revenue.other,
    pendingExpenses: p.pending,
  };
}

// ── Customer profitability ──────────────────────────────────────────────────

export async function customerProfitability(
  auth: AuthContext,
  q: CostingQuery,
): Promise<CustomerProfitabilityDto> {
  const c = await context(auth, q);
  const p = await periodCosts(auth, c);
  const period = summarise(p.components);
  const revenue = await invoicedRevenue(auth, c);

  const batches = await auth.db.productionBatch.findMany({
    where: { id: { in: p.batches.map((b) => b.id) } },
    include: { ...batchInclude, ...shareInclude },
  });
  const chem = await chemicalsByBatch(
    auth,
    batches.map((b) => b.id),
  );
  const customers = new Map<string, { id: string; code: string; name: string }>();
  const kgBy = new Map<string, D>();
  const directBy = new Map<string, D>();
  let direct = ZERO;
  for (const b of batches) {
    const cost = costBatch(b, chem.get(b.id), c).total;
    direct = direct.plus(cost);
    for (const { link, share } of orderShares(b.orders)) {
      const cust = link.order.customer;
      customers.set(cust.id, cust);
      directBy.set(cust.id, (directBy.get(cust.id) ?? ZERO).plus(cost.times(share)));
      if (b.stage === 'WASH' && b.weightKg !== null) {
        kgBy.set(cust.id, (kgBy.get(cust.id) ?? ZERO).plus(dec(b.weightKg).times(share)));
      }
    }
  }
  const missingCustomers = [...revenue.byCustomer.keys()].filter((id) => !customers.has(id));
  if (missingCustomers.length) {
    const rows = await auth.db.customer.findMany({
      where: { id: { in: missingCustomers } },
      select: { id: true, code: true, name: true },
    });
    for (const r of rows) customers.set(r.id, r);
  }
  const totalKg = [...kgBy.values()].reduce<D>((a, v) => a.plus(v), ZERO);
  // What the batches do not explain (labour, overheads, bills above the batch estimates) is shared by kg.
  const remainder = Prisma.Decimal.max(ZERO, period.total.minus(direct));

  let tRevenue = ZERO;
  let tKg = ZERO;
  let tDirect = ZERO;
  let tAllocated = ZERO;
  const rows = [...customers.values()].map((cust) => {
    const rev = revenue.byCustomer.get(cust.id) ?? ZERO;
    const kg = kgBy.get(cust.id) ?? ZERO;
    const dc = round2(directBy.get(cust.id) ?? ZERO);
    const alloc = totalKg.gt(0) ? round2(remainder.times(kg).dividedBy(totalKg)) : ZERO;
    const profit = rev.minus(dc).minus(alloc);
    tRevenue = tRevenue.plus(rev);
    tKg = tKg.plus(kg);
    tDirect = tDirect.plus(dc);
    tAllocated = tAllocated.plus(alloc);
    return {
      customer: cust,
      revenue: money(rev),
      kgProcessed: kg.toFixed(2),
      directCost: money(dc),
      allocatedCost: money(alloc),
      profit: money(profit),
      marginPercent: rev.gt(0) ? profit.dividedBy(rev).times(100).toFixed(1) : null,
      costPerKg: perKg(dc.plus(alloc), kg),
      revenuePerKg: perKg(rev, kg),
      _sort: rev,
    };
  });
  rows.sort(
    (a, b) => b._sort.comparedTo(a._sort) || a.customer.name.localeCompare(b.customer.name),
  );
  return {
    from: c.from,
    to: c.to,
    branch: c.branch,
    rows: rows.map(({ _sort: _, ...r }) => r),
    totals: {
      revenue: money(tRevenue),
      kgProcessed: tKg.toFixed(2),
      directCost: money(tDirect),
      allocatedCost: money(tAllocated),
      profit: money(tRevenue.minus(tDirect).minus(tAllocated)),
    },
    includesEstimates: period.by.estimated.gt(0),
  };
}
