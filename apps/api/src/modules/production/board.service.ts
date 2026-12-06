/** The production board, the capacity forecast and production statistics. */
import {
  BATCH_DELAY_GRACE_MINUTES,
  type BatchStage,
  type MachineStatus,
  type MachineType,
  type OrderPriority,
  type OrderStatus,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import { branchFilter, requireBranch } from '../../lib/branch-access.js';
import {
  addDays,
  formatDateOnly,
  localDate,
  parseDateOnly,
  zonedMidnight,
} from '../../lib/dates.js';
import { badRequest } from '../../lib/errors.js';
import { dec, sum } from '../../lib/money.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { isOverdue } from '../orders/orders.service.js';
import { toBatchSummary } from './batches.service.js';
import { decimalString, minutesBetween, tenantTimezone } from './common.js';

export const WORKING_MINUTES_PER_DAY = 600;
export const WORKING_HOURS_PER_DAY = WORKING_MINUTES_PER_DAY / 60;
const PRIORITY_RANK: Record<OrderPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2 };
/** Orders in the house that still have to go through the washers. */
const AWAITING_WASH: OrderStatus[] = ['COLLECTED', 'RECEIVED', 'COUNTED_SORTED', 'REWASH_REQUIRED'];

/** The branch filter for a report: the chosen branch, or every branch the caller may see. */
async function scope(auth: AuthContext, branchId: string | undefined) {
  if (branchId) {
    await requireBranch(auth, branchId);
    return { branchId };
  }
  return branchFilter(auth);
}

async function scopeBranches(auth: AuthContext, where: { branchId?: string | { in: string[] } }) {
  return auth.db.branch.findMany({
    where: where.branchId ? { id: where.branchId } : { isActive: true },
    select: { id: true, dailyTargetKg: true },
  });
}

// ── Weight estimates ───────────────────────────────────────────────────────

const estimateItemSelect = {
  unit: true,
  qtyExpected: true,
  qtyCollected: true,
  qtyReceived: true,
  weightKg: true,
  linenCategory: { select: { standardWeightKg: true } },
} satisfies Prisma.OrderItemSelect;
type EstimateItem = Prisma.OrderItemGetPayload<{ select: typeof estimateItemSelect }>;

function itemPieces(i: EstimateItem) {
  return i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected;
}

/** Recorded kg for weighed items, otherwise pieces × the category's standard weight. */
export function estimateKg(items: EstimateItem[]): Prisma.Decimal {
  return sum(
    items.map((i) =>
      i.unit === 'KG' && i.weightKg
        ? i.weightKg
        : dec(i.linenCategory.standardWeightKg ?? 0).times(itemPieces(i)),
    ),
  );
}

// ── Board ──────────────────────────────────────────────────────────────────

const QUEUE_STATUSES: Record<BatchStage, OrderStatus[]> = {
  WASH: ['COUNTED_SORTED', 'REWASH_REQUIRED'],
  DRY: ['WASHING'],
  IRON: ['DRYING'],
};
/** An order waits in a stage's queue only when no open batch of that stage, or of the one
 * before it, is holding it (a load still in the washer is not ready to dry). */
const BLOCKING_STAGES: Record<BatchStage, BatchStage[]> = {
  WASH: ['WASH'],
  DRY: ['WASH', 'DRY'],
  IRON: ['DRY', 'IRON'],
};

export async function productionBoard(auth: AuthContext, branchId: string | undefined) {
  const where = await scope(auth, branchId);
  const tz = await tenantTimezone(auth.db);
  const now = new Date();
  const todayStr = localDate(now, tz);
  const todayStart = zonedMidnight(todayStr, tz);

  const [orders, batches, machines, doneToday, branches] = await Promise.all([
    auth.db.laundryOrder.findMany({
      where: { ...where, status: { in: Object.values(QUEUE_STATUSES).flat() } },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        priority: true,
        isExpress: true,
        dueAt: true,
        customer: { select: { id: true, name: true } },
        items: { select: estimateItemSelect },
        batches: {
          where: { batch: { status: { in: ['PLANNED', 'RUNNING'] } } },
          select: { batch: { select: { stage: true } } },
        },
      },
      take: 1000,
    }),
    auth.db.productionBatch.findMany({
      where: { ...where, status: { in: ['PLANNED', 'RUNNING'] } },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        machine: { select: { id: true, code: true, name: true, capacityKg: true } },
        operator: { select: { id: true, name: true } },
        _count: { select: { orders: true } },
      },
      orderBy: [{ status: 'desc' }, { plannedStartAt: 'asc' }, { createdAt: 'asc' }],
    }),
    auth.db.machine.findMany({
      where: { ...where, status: { not: 'RETIRED' } },
      include: {
        batches: {
          where: { status: 'RUNNING' },
          select: { id: true, batchNumber: true },
          take: 1,
        },
      },
      orderBy: [{ type: 'asc' }, { code: 'asc' }],
    }),
    auth.db.productionBatch.findMany({
      where: { ...where, status: 'COMPLETED', completedAt: { gte: todayStart } },
      select: { stage: true, isRewash: true, weightKg: true },
    }),
    scopeBranches(auth, where),
  ]);

  const queues: Record<BatchStage, ReturnType<typeof queueRow>[]> = { WASH: [], DRY: [], IRON: [] };
  for (const o of orders) {
    const held = new Set(o.batches.map((b) => b.batch.stage as BatchStage));
    for (const stage of ['WASH', 'DRY', 'IRON'] as const) {
      if (!QUEUE_STATUSES[stage].includes(o.status as OrderStatus)) continue;
      if (BLOCKING_STAGES[stage].some((s) => held.has(s))) continue;
      queues[stage].push(queueRow(o, now));
    }
  }
  for (const q of Object.values(queues)) {
    q.sort(
      (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        Number(b.isExpress) - Number(a.isExpress) ||
        (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'),
    );
  }

  const washedToday = doneToday.filter((b) => b.stage === 'WASH');
  const kgWashed = sum(washedToday.map((b) => b.weightKg ?? 0));
  const targets = branches.filter((b) => b.dailyTargetKg);
  const targetKg = targets.length ? sum(targets.map((b) => b.dailyTargetKg!)) : null;

  return {
    branchId: branchId ?? null,
    queues: { wash: queues.WASH, dry: queues.DRY, iron: queues.IRON },
    batches: batches.map((b) => toBatchSummary(b, now)),
    machines: machines.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      type: m.type as MachineType,
      status: m.status as MachineStatus,
      capacityKg: decimalString(m.capacityKg, 2),
      isAvailable: m.status === 'OPERATIONAL' && !m.batches[0],
      currentBatch: m.batches[0] ?? null,
      branchId: m.branchId,
    })),
    today: {
      date: todayStr,
      kgWashed: kgWashed.toFixed(2),
      batchesCompleted: doneToday.length,
      rewashBatches: washedToday.filter((b) => b.isRewash).length,
      targetKg: targetKg ? targetKg.toFixed(2) : null,
      targetPercent:
        targetKg && targetKg.gt(0)
          ? Number(kgWashed.dividedBy(targetKg).times(100).toFixed(1))
          : null,
    },
  };
}

function queueRow(
  o: {
    id: string;
    orderNumber: string;
    status: string;
    priority: string;
    isExpress: boolean;
    dueAt: Date | null;
    customer: { id: string; name: string };
    items: EstimateItem[];
  },
  now: Date,
) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status as OrderStatus,
    customer: o.customer,
    pieces: o.items.reduce((n, i) => n + itemPieces(i), 0),
    estimatedKg: estimateKg(o.items).toFixed(2),
    dueAt: o.dueAt?.toISOString() ?? null,
    priority: o.priority as OrderPriority,
    isExpress: o.isExpress,
    isOverdue: isOverdue({ status: o.status as OrderStatus, dueAt: o.dueAt }, now),
  };
}

// ── Forecast ───────────────────────────────────────────────────────────────

/** Estimated washing load for the next days against the washers' rated capacity. */
export async function productionForecast(
  auth: AuthContext,
  branchId: string | undefined,
  days: number,
) {
  const where = await scope(auth, branchId);
  const tz = await tenantTimezone(auth.db);
  const today = localDate(new Date(), tz);
  const dates = Array.from({ length: days }, (_, i) =>
    formatDateOnly(addDays(parseDateOnly(today), i)),
  );
  const end = zonedMidnight(formatDateOnly(addDays(parseDateOnly(today), days)), tz);

  const [collections, due, washers] = await Promise.all([
    auth.db.laundryOrder.findMany({
      where: { ...where, status: 'SCHEDULED_COLLECTION', collectionDate: { lt: end } },
      select: { collectionDate: true, items: { select: estimateItemSelect } },
    }),
    auth.db.laundryOrder.findMany({
      where: { ...where, status: { in: AWAITING_WASH }, dueAt: { lt: end } },
      select: { dueAt: true, items: { select: estimateItemSelect } },
    }),
    auth.db.machine.findMany({
      where: { ...where, type: 'WASHER', status: 'OPERATIONAL' },
      select: { capacityKg: true, cycleMinutes: true },
    }),
  ]);

  // Late collections and overdue work all land on today.
  const dayOf = (at: Date) => {
    const d = localDate(at, tz);
    return d < today ? today : d;
  };
  const capacity = sum(
    washers
      .filter((w) => w.capacityKg && w.cycleMinutes && w.cycleMinutes > 0)
      .map((w) => dec(w.capacityKg).times(Math.floor(WORKING_MINUTES_PER_DAY / w.cycleMinutes!))),
  );

  return {
    branchId: branchId ?? null,
    estimated: true as const,
    workingMinutesPerDay: WORKING_MINUTES_PER_DAY,
    days: dates.map((date) => {
      const c = collections.filter((o) => o.collectionDate && dayOf(o.collectionDate) === date);
      const d = due.filter((o) => o.dueAt && dayOf(o.dueAt) === date);
      const collectionKg = sum(c.map((o) => estimateKg(o.items)));
      const dueKg = sum(d.map((o) => estimateKg(o.items)));
      return {
        date,
        collectionOrders: c.length,
        collectionKg: collectionKg.toFixed(2),
        dueOrders: d.length,
        dueKg: dueKg.toFixed(2),
        washerCapacityKg: capacity.toFixed(2),
        loadPercent: capacity.gt(0)
          ? Number(collectionKg.plus(dueKg).dividedBy(capacity).times(100).toFixed(1))
          : null,
      };
    }),
  };
}

// ── Statistics ─────────────────────────────────────────────────────────────

const MAX_STATS_DAYS = 366;

function percent(part: number, whole: number) {
  return whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : null;
}

/** Measured production figures for completed batches in a date range. */
export async function productionStats(
  auth: AuthContext,
  q: { branchId?: string; from?: string; to?: string },
) {
  const where = await scope(auth, q.branchId);
  const tz = await tenantTimezone(auth.db);
  const to = q.to ?? localDate(new Date(), tz);
  const from = q.from ?? formatDateOnly(addDays(parseDateOnly(to), -29));
  if (from > to) {
    throw badRequest('The start date must not be after the end date', [
      { path: 'from', message: 'After the end date' },
    ]);
  }
  const dayCount =
    Math.round((parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / 86_400_000) + 1;
  if (dayCount > MAX_STATS_DAYS) {
    throw badRequest(`Choose a range of at most ${MAX_STATS_DAYS} days`, [
      { path: 'from', message: 'Range too long' },
    ]);
  }
  const range = {
    gte: zonedMidnight(from, tz),
    lt: zonedMidnight(formatDateOnly(addDays(parseDateOnly(to), 1)), tz),
  };

  const [batches, machines, inspections] = await Promise.all([
    auth.db.productionBatch.findMany({
      where: { ...where, status: 'COMPLETED', completedAt: range },
      select: {
        stage: true,
        isRewash: true,
        weightKg: true,
        startedAt: true,
        completedAt: true,
        expectedMinutes: true,
        machineId: true,
        machine: { select: { capacityKg: true } },
        operator: { select: { id: true, name: true } },
      },
    }),
    auth.db.machine.findMany({
      where,
      select: { id: true, code: true, name: true, type: true, status: true },
      orderBy: [{ type: 'asc' }, { code: 'asc' }],
    }),
    auth.db.qualityInspection.findMany({
      where: { createdAt: range, order: where },
      select: { result: true, rewashPieces: true, stainedPieces: true, damagedPieces: true },
    }),
  ]);

  const minutes = (b: (typeof batches)[number]) =>
    b.startedAt && b.completedAt ? minutesBetween(b.startedAt, b.completedAt) : 0;
  const kg = (rows: typeof batches) => sum(rows.map((b) => b.weightKg ?? 0));
  const hours = (rows: typeof batches) =>
    (rows.reduce((n, b) => n + minutes(b), 0) / 60).toFixed(1);

  const wash = batches.filter((b) => b.stage === 'WASH');
  const rewash = wash.filter((b) => b.isRewash).length;
  const delayed = batches.filter(
    (b) => b.expectedMinutes && minutes(b) > b.expectedMinutes + BATCH_DELAY_GRACE_MINUTES,
  ).length;

  const machineRows = machines
    .map((m) => {
      const mine = batches.filter((b) => b.machineId === m.id);
      const factors = mine
        .filter((b) => b.weightKg && b.machine?.capacityKg && dec(b.machine.capacityKg).gt(0))
        .map((b) => dec(b.weightKg).dividedBy(b.machine!.capacityKg!));
      const running = mine.reduce((n, b) => n + minutes(b), 0);
      return {
        id: m.id,
        code: m.code,
        name: m.name,
        type: m.type as MachineType,
        status: m.status,
        batches: mine.length,
        kg: kg(mine).toFixed(2),
        runningHours: hours(mine),
        averageLoadFactor: factors.length
          ? Number(sum(factors).dividedBy(factors.length).toFixed(2))
          : null,
        utilizationPercent: Number(
          ((running / (dayCount * WORKING_MINUTES_PER_DAY)) * 100).toFixed(1),
        ),
      };
    })
    .filter((m) => m.status !== 'RETIRED' || m.batches > 0)
    .map(({ status: _status, ...m }) => m);

  const byOperator = new Map<string, { id: string; name: string; rows: typeof batches }>();
  for (const b of batches) {
    if (!b.operator) continue;
    const entry = byOperator.get(b.operator.id) ?? { ...b.operator, rows: [] };
    entry.rows.push(b);
    byOperator.set(b.operator.id, entry);
  }

  const failed = inspections.filter((i) => i.result === 'FAILED').length;
  const totalMinutes = batches.reduce((n, b) => n + minutes(b), 0);

  return {
    from,
    to,
    branchId: q.branchId ?? null,
    workingHoursPerDay: WORKING_HOURS_PER_DAY,
    totals: {
      kgWashed: kg(wash).toFixed(2),
      washBatches: wash.length,
      rewashBatches: rewash,
      rewashRate: percent(rewash, wash.length),
      batchesCompleted: batches.length,
      averageBatchMinutes: batches.length ? Math.round(totalMinutes / batches.length) : null,
      delayedBatches: delayed,
    },
    machines: machineRows,
    operators: [...byOperator.values()]
      .map((o) => ({
        id: o.id,
        name: o.name,
        batches: o.rows.length,
        kg: kg(o.rows).toFixed(2),
        runningHours: hours(o.rows),
      }))
      .sort((a, b) => b.batches - a.batches || a.name.localeCompare(b.name)),
    quality: {
      inspections: inspections.length,
      failed,
      failureRate: percent(failed, inspections.length),
      rewashPieces: inspections.reduce((n, i) => n + i.rewashPieces, 0),
      stainedPieces: inspections.reduce((n, i) => n + i.stainedPieces, 0),
      damagedPieces: inspections.reduce((n, i) => n + i.damagedPieces, 0),
    },
  };
}
