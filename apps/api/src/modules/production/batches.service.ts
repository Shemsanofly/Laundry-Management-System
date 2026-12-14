/** Production batches: one machine load at the wash, dry or iron stage. */
import {
  BATCH_DELAY_GRACE_MINUTES,
  STAGE_MACHINE_TYPE,
  STAGE_ORDER_STATUSES,
  type BatchStage,
  type BatchStatus,
  type OrderStatus,
  type batchCancelSchema,
  type batchCompleteSchema,
  type batchConsumptionSchema,
  type batchCreateSchema,
  type batchStartSchema,
  type batchUpdateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { branchFilter, requireBranch } from '../../lib/branch-access.js';
import { addDays, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { dec, sum } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  notifyLowStock,
  postStockMovement,
  type LowStockAlert,
} from '../inventory/stock-ledger.js';
import { performTransition, publishOrderEffects } from '../orders/orders.service.js';
import {
  decimalString,
  minutesBetween,
  publishProduction,
  userNames,
  userRef,
  versionConflict,
} from './common.js';

/** The order move made when a batch of each stage starts. */
const START_MOVES: Record<BatchStage, { from: OrderStatus[]; to: OrderStatus }> = {
  WASH: { from: ['COUNTED_SORTED', 'REWASH_REQUIRED'], to: 'WASHING' },
  DRY: { from: ['WASHING'], to: 'DRYING' },
  IRON: { from: ['DRYING'], to: 'IRONING' },
};
const OPEN_BATCH: BatchStatus[] = ['PLANNED', 'RUNNING'];
const CONSUMPTION_WINDOW_HOURS = 48;

// ── DTO mapping ────────────────────────────────────────────────────────────

const summaryInclude = {
  branch: { select: { id: true, code: true, name: true } },
  machine: { select: { id: true, code: true, name: true, capacityKg: true } },
  operator: { select: { id: true, name: true } },
  _count: { select: { orders: true } },
} satisfies Prisma.ProductionBatchInclude;
type SummaryRow = Prisma.ProductionBatchGetPayload<{ include: typeof summaryInclude }>;

const detailInclude = {
  ...summaryInclude,
  orders: {
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          status: true,
          customer: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
  },
  movements: {
    include: { item: { select: { id: true, sku: true, name: true, unit: true } } },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProductionBatchInclude;
type DetailRow = Prisma.ProductionBatchGetPayload<{ include: typeof detailInclude }>;

export function isDelayed(
  b: { status: string; startedAt: Date | null; expectedMinutes: number | null },
  now = new Date(),
) {
  return (
    b.status === 'RUNNING' &&
    !!b.startedAt &&
    !!b.expectedMinutes &&
    now.getTime() > b.startedAt.getTime() + (b.expectedMinutes + BATCH_DELAY_GRACE_MINUTES) * 60_000
  );
}

export function toBatchSummary(b: SummaryRow, now = new Date()) {
  const loadFactor =
    b.weightKg && b.machine?.capacityKg && dec(b.machine.capacityKg).gt(0)
      ? dec(b.weightKg).dividedBy(b.machine.capacityKg).toFixed(2)
      : null;
  return {
    id: b.id,
    batchNumber: b.batchNumber,
    stage: b.stage as BatchStage,
    status: b.status as BatchStatus,
    branch: b.branch,
    machine: b.machine
      ? { ...b.machine, capacityKg: decimalString(b.machine.capacityKg, 2) }
      : null,
    operator: b.operator,
    programme: b.programme,
    weightKg: decimalString(b.weightKg, 2),
    isRewash: b.isRewash,
    plannedStartAt: b.plannedStartAt?.toISOString() ?? null,
    startedAt: b.startedAt?.toISOString() ?? null,
    completedAt: b.completedAt?.toISOString() ?? null,
    expectedMinutes: b.expectedMinutes,
    durationMinutes: b.startedAt ? minutesBetween(b.startedAt, b.completedAt ?? now) : null,
    isDelayed: isDelayed(b, now),
    loadFactor,
    orderCount: b._count.orders,
    version: b.version,
    createdAt: b.createdAt.toISOString(),
  };
}

function toBatchDetail(b: DetailRow, names: Map<string, string>) {
  const consumption = b.movements
    .filter((m) => m.type === 'CONSUMPTION')
    .map((m) => ({
      movementId: m.id,
      item: { ...m.item, unit: m.item.unit as string },
      quantity: dec(m.quantity).negated().toFixed(3),
      unitCost: dec(m.unitCost).toFixed(4),
      totalCost: dec(m.totalCost).negated().toFixed(2),
      createdAt: m.createdAt.toISOString(),
    }));
  return {
    ...toBatchSummary(b),
    orders: b.orders.map((o) => ({
      id: o.order.id,
      orderNumber: o.order.orderNumber,
      status: o.order.status as OrderStatus,
      customer: o.order.customer,
      weightKg: decimalString(o.weightKg, 2),
      pieces: o.pieces,
    })),
    energyKwh: decimalString(b.energyKwh, 2),
    waterLitres: decimalString(b.waterLitres, 1),
    notes: b.notes,
    consumption,
    chemicalCost: sum(consumption.map((c) => c.totalCost)).toFixed(2),
    createdBy: userRef(names, b.createdById),
    startedBy: userRef(names, b.startedById),
    completedBy: userRef(names, b.completedById),
  };
}

async function loadBatch(db: AuthContext['db'] | TenantTx, auth: AuthContext, id: string) {
  const b = await db.productionBatch.findFirst({ where: { id, ...branchFilter(auth) } });
  if (!b) throw notFound('Batch');
  return b;
}

export async function getBatch(auth: AuthContext, id: string) {
  const b = await auth.db.productionBatch.findFirst({
    where: { id, ...branchFilter(auth) },
    include: detailInclude,
  });
  if (!b) throw notFound('Batch');
  const names = await userNames(auth.db, [b.createdById, b.startedById, b.completedById]);
  return toBatchDetail(b, names);
}

// ── Listing ────────────────────────────────────────────────────────────────

export interface BatchListQuery {
  branchId?: string;
  stage?: BatchStage;
  status?: BatchStatus;
  machineId?: string;
  from?: string;
  to?: string;
  search?: string;
  delayedOnly: boolean;
  page: number;
  pageSize: number;
}

export async function listBatches(auth: AuthContext, q: BatchListQuery) {
  const and: Prisma.ProductionBatchWhereInput[] = [branchFilter(auth)];
  if (q.branchId) and.push({ branchId: q.branchId });
  if (q.stage) and.push({ stage: q.stage });
  if (q.status) and.push({ status: q.status });
  if (q.machineId) and.push({ machineId: q.machineId });
  if (q.search) and.push({ batchNumber: { contains: q.search, mode: 'insensitive' } });
  if (q.from || q.to) {
    const range = {
      ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
      ...(q.to ? { lt: addDays(parseDateOnly(q.to), 1) } : {}),
    };
    and.push({ OR: [{ completedAt: range }, { completedAt: null, createdAt: range }] });
  }
  if (q.delayedOnly) {
    // Delay depends on the clock; the few running batches are filtered in memory.
    and.push({ status: 'RUNNING' });
    const rows = await auth.db.productionBatch.findMany({
      where: { AND: and },
      include: summaryInclude,
      orderBy: { startedAt: 'asc' },
      take: 500,
    });
    const delayed = rows.filter((b) => isDelayed(b));
    const start = (q.page - 1) * q.pageSize;
    return paginated(
      delayed.slice(start, start + q.pageSize).map((b) => toBatchSummary(b)),
      delayed.length,
      q.page,
      q.pageSize,
    );
  }
  const where = { AND: and };
  const [rows, total] = await Promise.all([
    auth.db.productionBatch.findMany({
      where,
      include: summaryInclude,
      orderBy: [{ createdAt: 'desc' }, { batchNumber: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.productionBatch.count({ where }),
  ]);
  return paginated(
    rows.map((b) => toBatchSummary(b)),
    total,
    q.page,
    q.pageSize,
  );
}

// ── Validation ─────────────────────────────────────────────────────────────

type MachineRow = Prisma.MachineGetPayload<object>;

async function checkMachine(
  db: AuthContext['db'] | TenantTx,
  machineId: string,
  branchId: string,
  stage: BatchStage,
): Promise<MachineRow> {
  const m = await db.machine.findFirst({ where: { id: machineId } });
  if (!m || m.branchId !== branchId) {
    throw badRequest('Choose a machine at the batch’s branch', [
      { path: 'machineId', message: 'Unknown machine for this branch' },
    ]);
  }
  if (m.type !== STAGE_MACHINE_TYPE[stage]) {
    throw badRequest(
      `A ${stage.toLowerCase()} batch needs a ${STAGE_MACHINE_TYPE[stage].toLowerCase()}`,
      [{ path: 'machineId', message: 'Wrong machine type for this stage' }],
    );
  }
  if (m.status !== 'OPERATIONAL') {
    throw conflict(
      `${m.name} is not available (${m.status.toLowerCase().replace('_', ' ')})`,
      'MACHINE_UNAVAILABLE',
    );
  }
  return m;
}

function checkCapacity(
  machine: MachineRow | null,
  weightKg: Prisma.Decimal.Value | null | undefined,
) {
  if (machine?.capacityKg && weightKg && dec(weightKg).gt(machine.capacityKg)) {
    throw conflict(
      `${dec(weightKg).toFixed(2)} kg is over ${machine.name}’s capacity of ${dec(machine.capacityKg).toFixed(2)} kg`,
      'OVER_CAPACITY',
    );
  }
}

async function checkOperator(
  db: AuthContext['db'] | TenantTx,
  operatorId: string,
  branchId: string,
) {
  const e = await db.employee.findFirst({ where: { id: operatorId } });
  if (!e || e.branchId !== branchId || e.status !== 'ACTIVE') {
    throw badRequest('Choose an active employee of the batch’s branch', [
      { path: 'operatorId', message: 'Unknown or inactive employee for this branch' },
    ]);
  }
}

async function checkOrders(
  db: AuthContext['db'] | TenantTx,
  orders: { orderId: string }[],
  branchId: string,
  stage: BatchStage,
  excludeBatchId?: string,
) {
  const ids = orders.map((o) => o.orderId);
  const rows = await db.laundryOrder.findMany({
    where: { id: { in: ids }, branchId },
    select: { id: true, orderNumber: true, status: true },
  });
  if (rows.length !== ids.length) {
    throw badRequest('Every order must exist at the batch’s branch', [
      { path: 'orders', message: 'Unknown order or an order of another branch' },
    ]);
  }
  const allowed = STAGE_ORDER_STATUSES[stage];
  const wrong = rows.filter((o) => !allowed.includes(o.status as OrderStatus));
  if (wrong.length) {
    throw conflict(
      `Not ready for ${stage.toLowerCase()}: ${wrong.map((o) => o.orderNumber).join(', ')}`,
      'ORDER_NOT_READY',
    );
  }
  const busy = await db.productionBatchOrder.findMany({
    where: {
      orderId: { in: ids },
      batch: {
        stage,
        status: { in: OPEN_BATCH },
        ...(excludeBatchId ? { id: { not: excludeBatchId } } : {}),
      },
    },
    include: {
      order: { select: { orderNumber: true } },
      batch: { select: { batchNumber: true } },
    },
  });
  if (busy.length) {
    throw conflict(
      `Already on an open ${stage.toLowerCase()} batch: ${busy
        .map((b) => `${b.order.orderNumber} (${b.batch.batchNumber})`)
        .join(', ')}`,
      'ORDER_ON_BATCH',
    );
  }
}

// ── Mutations ──────────────────────────────────────────────────────────────

export async function createBatch(
  auth: AuthContext,
  input: z.output<typeof batchCreateSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId);
  const machine = input.machineId
    ? await checkMachine(auth.db, input.machineId, input.branchId, input.stage)
    : null;
  checkCapacity(machine, input.weightKg);
  if (input.operatorId) await checkOperator(auth.db, input.operatorId, input.branchId);
  await checkOrders(auth.db, input.orders, input.branchId, input.stage);

  const batch = await auth.db.$transaction(async (tx) => {
    const batchNumber = await nextDocumentNumber(tx, auth.tenantId, 'batch', 'BAT');
    const b = await tx.productionBatch.create({
      data: {
        tenantId: auth.tenantId,
        branchId: input.branchId,
        batchNumber,
        stage: input.stage,
        machineId: input.machineId ?? null,
        operatorId: input.operatorId ?? null,
        programme: input.programme ?? null,
        weightKg: input.weightKg ?? null,
        isRewash: input.isRewash,
        plannedStartAt: input.plannedStartAt ? new Date(input.plannedStartAt) : null,
        notes: input.notes ?? null,
        createdById: auth.userId,
      },
    });
    await tx.productionBatchOrder.createMany({
      data: input.orders.map((o) => ({
        tenantId: auth.tenantId,
        batchId: b.id,
        orderId: o.orderId,
        weightKg: o.weightKg ?? null,
        pieces: o.pieces ?? null,
      })),
    });
    await auditByUser(tx, auth, meta, 'batch.created', 'production_batch', b.id, {
      batchNumber,
      stage: b.stage,
      orders: input.orders.length,
    });
    return b;
  });
  publishProduction(auth, { batchId: batch.id });
  return getBatch(auth, batch.id);
}

export async function updateBatch(
  auth: AuthContext,
  id: string,
  input: z.output<typeof batchUpdateSchema>,
  meta: RequestMeta,
) {
  const b = await loadBatch(auth.db, auth, id);
  if (b.version !== input.version) versionConflict('batch');
  if (b.status !== 'PLANNED')
    throw conflict('Only planned batches can be changed', 'INVALID_STATE');
  const stage = b.stage as BatchStage;
  const machineId = input.machineId === undefined ? b.machineId : input.machineId;
  const machine = machineId
    ? input.machineId !== undefined
      ? await checkMachine(auth.db, machineId, b.branchId, stage)
      : await auth.db.machine.findFirst({ where: { id: machineId } })
    : null;
  checkCapacity(machine, input.weightKg === undefined ? b.weightKg : input.weightKg);
  if (input.operatorId) await checkOperator(auth.db, input.operatorId, b.branchId);
  if (input.orders) await checkOrders(auth.db, input.orders, b.branchId, stage, b.id);

  await auth.db.$transaction(async (tx) => {
    const res = await tx.productionBatch.updateMany({
      where: { id, version: input.version },
      data: {
        ...(input.machineId !== undefined ? { machineId: input.machineId } : {}),
        ...(input.operatorId !== undefined ? { operatorId: input.operatorId } : {}),
        ...(input.programme !== undefined ? { programme: input.programme } : {}),
        ...(input.weightKg !== undefined ? { weightKg: input.weightKg } : {}),
        ...(input.isRewash !== undefined ? { isRewash: input.isRewash } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.plannedStartAt !== undefined
          ? { plannedStartAt: input.plannedStartAt ? new Date(input.plannedStartAt) : null }
          : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict('batch');
    if (input.orders) {
      await tx.productionBatchOrder.deleteMany({ where: { batchId: id } });
      await tx.productionBatchOrder.createMany({
        data: input.orders.map((o) => ({
          tenantId: auth.tenantId,
          batchId: id,
          orderId: o.orderId,
          weightKg: o.weightKg ?? null,
          pieces: o.pieces ?? null,
        })),
      });
    }
    const { version: _v, ...changes } = input;
    await auditByUser(tx, auth, meta, 'batch.updated', 'production_batch', id, changes);
  });
  publishProduction(auth, { batchId: id });
  return getBatch(auth, id);
}

export async function startBatch(
  auth: AuthContext,
  id: string,
  input: z.output<typeof batchStartSchema>,
  meta: RequestMeta,
) {
  const b = await loadBatch(auth.db, auth, id);
  if (b.version !== input.version) versionConflict('batch');
  if (b.status !== 'PLANNED')
    throw conflict('Only planned batches can be started', 'INVALID_STATE');
  if (!b.machineId) {
    throw badRequest('Assign a machine before starting', [
      { path: 'machineId', message: 'Required to start' },
    ]);
  }
  const weightKg = input.weightKg ?? b.weightKg;
  if (!weightKg) {
    throw badRequest('Weigh the load before starting', [
      { path: 'weightKg', message: 'Required to start' },
    ]);
  }
  const stage = b.stage as BatchStage;
  const move = START_MOVES[stage];

  const effects = await auth.db.$transaction(async (tx) => {
    // Lock the machine so two batches cannot start on it at once.
    await tx.$queryRaw`SELECT id FROM "Machine" WHERE id = ${b.machineId} AND "tenantId" = ${auth.tenantId} FOR UPDATE`;
    const machine = await checkMachine(tx, b.machineId!, b.branchId, stage);
    const busy = await tx.productionBatch.findFirst({
      where: { machineId: machine.id, status: 'RUNNING', id: { not: id } },
      select: { batchNumber: true },
    });
    if (busy) {
      throw conflict(`${machine.name} is running batch ${busy.batchNumber}`, 'MACHINE_BUSY');
    }
    checkCapacity(machine, weightKg);
    const res = await tx.productionBatch.updateMany({
      where: { id, version: input.version, status: 'PLANNED' },
      data: {
        status: 'RUNNING',
        weightKg,
        startedAt: new Date(),
        startedById: auth.userId,
        expectedMinutes: machine.cycleMinutes,
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict('batch');
    const links = await tx.productionBatchOrder.findMany({ where: { batchId: id } });
    const orders = await tx.laundryOrder.findMany({
      where: { id: { in: links.map((l) => l.orderId) } },
    });
    const moved = [];
    for (const order of orders) {
      if (!move.from.includes(order.status as OrderStatus)) continue;
      moved.push(
        await performTransition(tx, auth, order, move.to, {
          note: `Batch ${b.batchNumber} started on ${machine.code}`,
        }),
      );
    }
    await auditByUser(tx, auth, meta, 'batch.started', 'production_batch', id, {
      machineId: machine.id,
      weightKg: dec(weightKg).toFixed(2),
      ordersMoved: moved.length,
    });
    return moved;
  });
  for (const e of effects) await publishOrderEffects(auth, e);
  publishProduction(auth, { batchId: id });
  return getBatch(auth, id);
}

export async function completeBatch(
  auth: AuthContext,
  id: string,
  input: z.output<typeof batchCompleteSchema>,
  meta: RequestMeta,
) {
  const b = await loadBatch(auth.db, auth, id);
  if (b.version !== input.version) versionConflict('batch');
  if (b.status !== 'RUNNING')
    throw conflict('Only running batches can be completed', 'INVALID_STATE');
  const now = new Date();
  const hours = dec(now.getTime() - b.startedAt!.getTime())
    .dividedBy(3_600_000)
    .toDecimalPlaces(1);
  await auth.db.$transaction(async (tx) => {
    const res = await tx.productionBatch.updateMany({
      where: { id, version: input.version, status: 'RUNNING' },
      data: {
        status: 'COMPLETED',
        completedAt: now,
        completedById: auth.userId,
        ...(input.weightKg ? { weightKg: input.weightKg } : {}),
        ...(input.energyKwh !== undefined ? { energyKwh: input.energyKwh } : {}),
        ...(input.waterLitres !== undefined ? { waterLitres: input.waterLitres } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict('batch');
    if (b.machineId && hours.gt(0)) {
      await tx.machine.update({
        where: { id: b.machineId },
        data: { operatingHours: { increment: hours } },
      });
    }
    await auditByUser(tx, auth, meta, 'batch.completed', 'production_batch', id, {
      runHours: hours.toFixed(1),
      ...(input.energyKwh ? { energyKwh: input.energyKwh } : {}),
      ...(input.waterLitres ? { waterLitres: input.waterLitres } : {}),
    });
  });
  publishProduction(auth, { batchId: id });
  return getBatch(auth, id);
}

export async function cancelBatch(
  auth: AuthContext,
  id: string,
  input: z.output<typeof batchCancelSchema>,
  meta: RequestMeta,
) {
  const b = await loadBatch(auth.db, auth, id);
  if (b.version !== input.version) versionConflict('batch');
  if (b.status === 'RUNNING' && !auth.permissions.has('production.approve')) {
    throw forbidden('Cancelling a running batch requires production approval rights');
  }
  if (b.status !== 'PLANNED' && b.status !== 'RUNNING') {
    throw conflict('Only planned or running batches can be cancelled', 'INVALID_STATE');
  }
  await auth.db.$transaction(async (tx) => {
    const res = await tx.productionBatch.updateMany({
      where: { id, version: input.version },
      data: {
        status: 'CANCELLED',
        notes: [b.notes, `Cancelled: ${input.reason}`].filter(Boolean).join('\n').slice(0, 1000),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict('batch');
    await auditByUser(tx, auth, meta, 'batch.cancelled', 'production_batch', id, {
      from: b.status,
      reason: input.reason,
    });
  });
  publishProduction(auth, { batchId: id });
  return getBatch(auth, id);
}

export async function recordConsumption(
  auth: AuthContext,
  id: string,
  input: z.output<typeof batchConsumptionSchema>,
  meta: RequestMeta,
) {
  const b = await loadBatch(auth.db, auth, id);
  const recentlyDone =
    b.status === 'COMPLETED' &&
    !!b.completedAt &&
    Date.now() - b.completedAt.getTime() <= CONSUMPTION_WINDOW_HOURS * 3_600_000;
  if (b.status !== 'RUNNING' && !recentlyDone) {
    throw conflict(
      `Chemicals can be recorded on running batches or within ${CONSUMPTION_WINDOW_HOURS} hours of completion`,
      'INVALID_STATE',
    );
  }
  // One movement per item, even if the item is listed twice.
  const totals = new Map<string, Prisma.Decimal>();
  for (const i of input.items)
    totals.set(i.itemId, (totals.get(i.itemId) ?? dec(0)).plus(i.quantity));

  const alerts = await auth.db.$transaction(async (tx) => {
    const out: (LowStockAlert | null)[] = [];
    for (const [itemId, quantity] of totals) {
      const posted = await postStockMovement(tx, auth, {
        itemId,
        branchId: b.branchId,
        type: 'CONSUMPTION',
        quantity: quantity.negated(),
        batchId: id,
        reason: `Batch ${b.batchNumber}`,
      });
      out.push(posted.lowStock);
    }
    await auditByUser(tx, auth, meta, 'batch.consumption_recorded', 'production_batch', id, {
      items: [...totals].map(([itemId, q]) => ({ itemId, quantity: q.toFixed(3) })),
    });
    return out;
  });
  await notifyLowStock(auth, alerts);
  publishProduction(auth, { batchId: id });
  return getBatch(auth, id);
}
