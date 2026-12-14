/** Machines and their maintenance records (breakdowns, scheduled service, inspections). */
import type {
  machineInputSchema,
  machineUpdateSchema,
  maintenanceCancelSchema,
  maintenanceCompleteSchema,
  maintenanceCreateSchema,
  MachineStatus,
  MachineType,
  MaintenanceStatus,
  MaintenanceType,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { branchFilter, requireBranch } from '../../lib/branch-access.js';
import {
  addDays,
  dateOnlyOrNull,
  formatDateOnly,
  localDate,
  parseDateOnly,
} from '../../lib/dates.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { dec } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import {
  decimalString,
  minutesBetween,
  publishProduction,
  tenantTimezone,
  userNames,
  userRef,
  versionConflict,
} from './common.js';

const OPEN_MAINTENANCE: MaintenanceStatus[] = ['OPEN', 'IN_PROGRESS'];

// ── Machines ───────────────────────────────────────────────────────────────

export const machineInclude = {
  branch: { select: { id: true, code: true, name: true } },
  batches: {
    where: { status: 'RUNNING' },
    select: { id: true, batchNumber: true },
    take: 1,
  },
  _count: { select: { maintenance: { where: { status: { in: OPEN_MAINTENANCE } } } } },
} satisfies Prisma.MachineInclude;
type MachineRow = Prisma.MachineGetPayload<{ include: typeof machineInclude }>;

export function toMachineDto(m: MachineRow, today: string) {
  const running = m.batches[0] ?? null;
  const due = m.nextMaintenanceDue ? formatDateOnly(m.nextMaintenanceDue) : null;
  return {
    id: m.id,
    code: m.code,
    name: m.name,
    type: m.type as MachineType,
    status: m.status as MachineStatus,
    branch: m.branch,
    capacityKg: decimalString(m.capacityKg, 2),
    cycleMinutes: m.cycleMinutes,
    powerKw: decimalString(m.powerKw, 2),
    waterLitresPerCycle: decimalString(m.waterLitresPerCycle, 1),
    manufacturer: m.manufacturer,
    model: m.model,
    serialNumber: m.serialNumber,
    purchaseDate: dateOnlyOrNull(m.purchaseDate),
    operatingHours: m.operatingHours.toFixed(1),
    maintenanceIntervalDays: m.maintenanceIntervalDays,
    nextMaintenanceDue: due,
    notes: m.notes,
    isAvailable: m.status === 'OPERATIONAL' && !running,
    currentBatch: running,
    maintenanceDue:
      !!due && m.status !== 'RETIRED' && due <= formatDateOnly(addDays(parseDateOnly(today), 7)),
    openMaintenance: m._count.maintenance,
    version: m.version,
    createdAt: m.createdAt.toISOString(),
  };
}

async function today(auth: AuthContext) {
  return localDate(new Date(), await tenantTimezone(auth.db));
}

async function loadMachine(db: AuthContext['db'] | TenantTx, auth: AuthContext, id: string) {
  const m = await db.machine.findFirst({ where: { id, ...branchFilter(auth) } });
  if (!m) throw notFound('Machine');
  return m;
}

export async function getMachine(auth: AuthContext, id: string) {
  const m = await auth.db.machine.findFirst({
    where: { id, ...branchFilter(auth) },
    include: machineInclude,
  });
  if (!m) throw notFound('Machine');
  return toMachineDto(m, await today(auth));
}

export interface MachineListQuery {
  branchId?: string;
  type?: MachineType;
  status?: MachineStatus;
  search?: string;
  includeRetired: boolean;
}

export async function listMachines(auth: AuthContext, q: MachineListQuery) {
  const where: Prisma.MachineWhereInput = {
    ...branchFilter(auth),
    ...(q.branchId ? { AND: [{ branchId: q.branchId }] } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.status ? { status: q.status } : q.includeRetired ? {} : { status: { not: 'RETIRED' } }),
    ...(q.search
      ? {
          OR: [
            { code: { contains: q.search, mode: 'insensitive' } },
            { name: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const rows = await auth.db.machine.findMany({
    where,
    include: machineInclude,
    orderBy: [{ type: 'asc' }, { code: 'asc' }],
    take: 500,
  });
  const t = await today(auth);
  return { data: rows.map((m) => toMachineDto(m, t)) };
}

function machineData(input: Partial<z.output<typeof machineInputSchema>>) {
  const data: Prisma.MachineUncheckedUpdateInput = {};
  const copy = [
    'code',
    'name',
    'type',
    'capacityKg',
    'cycleMinutes',
    'powerKw',
    'waterLitresPerCycle',
    'manufacturer',
    'model',
    'serialNumber',
    'operatingHours',
    'maintenanceIntervalDays',
    'notes',
  ] as const;
  for (const k of copy) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  if (input.purchaseDate !== undefined)
    data.purchaseDate = input.purchaseDate ? parseDateOnly(input.purchaseDate) : null;
  if (input.nextMaintenanceDue !== undefined)
    data.nextMaintenanceDue = input.nextMaintenanceDue
      ? parseDateOnly(input.nextMaintenanceDue)
      : null;
  return data;
}

function duplicateCode(err: unknown): never {
  if (isUniqueViolation(err)) {
    throw conflict('Another machine already uses this code', 'DUPLICATE_CODE');
  }
  throw err;
}

export async function createMachine(
  auth: AuthContext,
  input: z.output<typeof machineInputSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId);
  try {
    const m = await auth.db.$transaction(async (tx) => {
      const created = await tx.machine.create({
        data: {
          ...(machineData(input) as Prisma.MachineUncheckedCreateInput),
          tenantId: auth.tenantId,
          branchId: input.branchId,
          code: input.code,
          name: input.name,
          type: input.type,
        },
      });
      await auditByUser(tx, auth, meta, 'machine.created', 'machine', created.id, {
        code: created.code,
        type: created.type,
      });
      return created;
    });
    publishProduction(auth, { machineId: m.id });
    return getMachine(auth, m.id);
  } catch (err) {
    duplicateCode(err);
  }
}

export async function updateMachine(
  auth: AuthContext,
  id: string,
  input: z.output<typeof machineUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadMachine(auth.db, auth, id);
  if (before.version !== input.version) versionConflict('machine');
  const running = await auth.db.productionBatch.count({
    where: { machineId: id, status: 'RUNNING' },
  });
  if (input.branchId && input.branchId !== before.branchId) {
    await requireBranch(auth, input.branchId);
    if (running)
      throw conflict('Finish the running batch before moving the machine', 'MACHINE_BUSY');
  }
  if (input.type && input.type !== before.type) {
    const used = await auth.db.productionBatch.count({ where: { machineId: id } });
    if (used) throw conflict('A machine that has run batches cannot change type', 'MACHINE_IN_USE');
  }
  if (input.status && input.status !== before.status) {
    const open = await auth.db.maintenanceRecord.count({
      where: { machineId: id, status: { in: OPEN_MAINTENANCE } },
    });
    if (open)
      throw conflict(
        'Complete or cancel the open maintenance first; it sets the machine status',
        'MAINTENANCE_OPEN',
      );
    if (input.status === 'RETIRED' && running)
      throw conflict('Finish the running batch before retiring the machine', 'MACHINE_BUSY');
  }
  try {
    await auth.db.$transaction(async (tx) => {
      const data = {
        ...machineData(input),
        ...(input.branchId ? { branchId: input.branchId } : {}),
        ...(input.status ? { status: input.status } : {}),
        version: { increment: 1 },
      };
      const res = await tx.machine.updateMany({ where: { id, version: input.version }, data });
      if (res.count === 0) versionConflict('machine');
      const { version: _v, ...changes } = input;
      await auditByUser(tx, auth, meta, 'machine.updated', 'machine', id, changes);
    });
  } catch (err) {
    duplicateCode(err);
  }
  publishProduction(auth, { machineId: id });
  return getMachine(auth, id);
}

export async function deleteMachine(auth: AuthContext, id: string, meta: RequestMeta) {
  const m = await loadMachine(auth.db, auth, id);
  const [batches, maintenance, expenses] = await Promise.all([
    auth.db.productionBatch.count({ where: { machineId: id } }),
    auth.db.maintenanceRecord.count({ where: { machineId: id } }),
    auth.db.expense.count({ where: { machineId: id } }),
  ]);
  if (batches || maintenance || expenses) {
    throw conflict(
      'This machine has history (batches, maintenance or expenses). Set it to Retired instead.',
      'MACHINE_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.machine.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'machine.deleted', 'machine', id, { code: m.code });
  });
  publishProduction(auth, { machineId: id });
}

/**
 * Derives a machine's status from its open maintenance: an open breakdown keeps it BROKEN_DOWN,
 * work in progress makes it UNDER_MAINTENANCE, otherwise it is OPERATIONAL. Retired stays retired.
 */
async function settleMachineStatus(tx: TenantTx, machineId: string) {
  const m = await tx.machine.findFirstOrThrow({ where: { id: machineId } });
  if (m.status === 'RETIRED') return m.status;
  const open = await tx.maintenanceRecord.findMany({
    where: { machineId, status: { in: OPEN_MAINTENANCE } },
    select: { type: true, status: true },
  });
  const status: MachineStatus = open.some((o) => o.type === 'BREAKDOWN')
    ? 'BROKEN_DOWN'
    : open.some((o) => o.status === 'IN_PROGRESS')
      ? 'UNDER_MAINTENANCE'
      : 'OPERATIONAL';
  if (status !== m.status) {
    await tx.machine.update({
      where: { id: machineId },
      data: { status, version: { increment: 1 } },
    });
  }
  return status;
}

// ── Maintenance ────────────────────────────────────────────────────────────

const maintenanceInclude = {
  machine: {
    select: { id: true, code: true, name: true, type: true, status: true, branchId: true },
  },
  expense: { select: { id: true, expenseNumber: true, status: true } },
} satisfies Prisma.MaintenanceRecordInclude;
type MaintenanceRow = Prisma.MaintenanceRecordGetPayload<{ include: typeof maintenanceInclude }>;

function toMaintenanceDto(
  r: MaintenanceRow,
  names: Map<string, string>,
  runningBatch: { id: string; batchNumber: string } | null = null,
) {
  return {
    id: r.id,
    machine: {
      ...r.machine,
      type: r.machine.type as MachineType,
      status: r.machine.status as MachineStatus,
    },
    type: r.type as MaintenanceType,
    status: r.status as MaintenanceStatus,
    title: r.title,
    description: r.description,
    scheduledFor: dateOnlyOrNull(r.scheduledFor),
    reportedAt: r.reportedAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    completedAt: r.completedAt?.toISOString() ?? null,
    downtimeMinutes: r.downtimeMinutes,
    cost: decimalString(r.cost, 2),
    performedBy: r.performedBy,
    resolution: r.resolution,
    reportedBy: userRef(names, r.reportedById),
    completedBy: userRef(names, r.completedById),
    expense: r.expense ? { ...r.expense, status: r.expense.status as string } : null,
    runningBatch,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  };
}

const maintenanceScope = (auth: AuthContext): Prisma.MaintenanceRecordWhereInput =>
  auth.allBranches ? {} : { machine: { branchId: { in: auth.branchIds } } };

async function loadMaintenance(auth: AuthContext, id: string) {
  const r = await auth.db.maintenanceRecord.findFirst({ where: { id, ...maintenanceScope(auth) } });
  if (!r) throw notFound('Maintenance record');
  return r;
}

export async function getMaintenance(
  auth: AuthContext,
  id: string,
  runningBatch: { id: string; batchNumber: string } | null = null,
) {
  const r = await auth.db.maintenanceRecord.findFirst({
    where: { id, ...maintenanceScope(auth) },
    include: maintenanceInclude,
  });
  if (!r) throw notFound('Maintenance record');
  const names = await userNames(auth.db, [r.reportedById, r.completedById]);
  return toMaintenanceDto(r, names, runningBatch);
}

export interface MaintenanceListQuery {
  machineId?: string;
  status?: MaintenanceStatus;
  type?: MaintenanceType;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export async function listMaintenance(auth: AuthContext, q: MaintenanceListQuery) {
  const where: Prisma.MaintenanceRecordWhereInput = {
    ...maintenanceScope(auth),
    ...(q.machineId ? { machineId: q.machineId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.from || q.to
      ? {
          reportedAt: {
            ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
            ...(q.to ? { lt: addDays(parseDateOnly(q.to), 1) } : {}),
          },
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.maintenanceRecord.findMany({
      where,
      include: maintenanceInclude,
      orderBy: { reportedAt: 'desc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.maintenanceRecord.count({ where }),
  ]);
  const names = await userNames(
    auth.db,
    rows.flatMap((r) => [r.reportedById, r.completedById]),
  );
  return paginated(
    rows.map((r) => toMaintenanceDto(r, names)),
    total,
    q.page,
    q.pageSize,
  );
}

export async function dueMaintenance(auth: AuthContext, days: number) {
  const t = await today(auth);
  const limit = addDays(parseDateOnly(t), days);
  const machines = await auth.db.machine.findMany({
    where: {
      ...branchFilter(auth),
      status: { not: 'RETIRED' },
      nextMaintenanceDue: { not: null, lte: limit },
    },
    include: {
      branch: { select: { id: true, code: true, name: true } },
      _count: { select: { maintenance: { where: { status: { in: OPEN_MAINTENANCE } } } } },
    },
    orderBy: { nextMaintenanceDue: 'asc' },
    take: 500,
  });
  const todayDate = parseDateOnly(t);
  return {
    data: machines.map((m) => {
      const daysUntilDue = Math.round(
        (m.nextMaintenanceDue!.getTime() - todayDate.getTime()) / 86_400_000,
      );
      return {
        machine: {
          id: m.id,
          code: m.code,
          name: m.name,
          type: m.type as MachineType,
          status: m.status as MachineStatus,
          branch: m.branch,
        },
        nextMaintenanceDue: formatDateOnly(m.nextMaintenanceDue!),
        daysUntilDue,
        isOverdue: daysUntilDue < 0,
        openMaintenance: m._count.maintenance,
      };
    }),
  };
}

export async function createMaintenance(
  auth: AuthContext,
  input: z.output<typeof maintenanceCreateSchema>,
  meta: RequestMeta,
) {
  if (input.type !== 'BREAKDOWN' && !auth.permissions.has('machines.edit')) {
    throw forbidden('Scheduling maintenance requires permission to edit machines');
  }
  const machine = await loadMachine(auth.db, auth, input.machineId);
  if (machine.status === 'RETIRED') throw conflict('This machine is retired', 'MACHINE_RETIRED');
  const running = await auth.db.productionBatch.findFirst({
    where: { machineId: machine.id, status: 'RUNNING' },
    select: { id: true, batchNumber: true },
  });
  const record = await auth.db.$transaction(async (tx) => {
    const r = await tx.maintenanceRecord.create({
      data: {
        tenantId: auth.tenantId,
        machineId: machine.id,
        type: input.type,
        title: input.title,
        description: input.description ?? null,
        scheduledFor: input.scheduledFor ? parseDateOnly(input.scheduledFor) : null,
        reportedById: auth.userId,
      },
    });
    if (input.type === 'BREAKDOWN') await settleMachineStatus(tx, machine.id);
    await auditByUser(
      tx,
      auth,
      meta,
      input.type === 'BREAKDOWN' ? 'machine.breakdown_reported' : 'maintenance.scheduled',
      'machine',
      machine.id,
      { maintenanceId: r.id, type: r.type, title: r.title },
    );
    return r;
  });
  if (input.type === 'BREAKDOWN') {
    const recipients = await usersWithPermission(auth.tenantId, 'machines.edit', machine.branchId);
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: recipients.filter((id) => id !== auth.userId),
      type: 'machine.breakdown',
      severity: 'critical',
      title: `Breakdown: ${machine.name} (${machine.code})`,
      body: running
        ? `${input.title}. Batch ${running.batchNumber} was running on it.`
        : input.title,
      link: `/production/machines/${machine.id}`,
      data: { machineId: machine.id, maintenanceId: record.id },
      params: {
        machine: machine.name,
        code: machine.code,
        title: input.title,
        ...(running ? { batch: running.batchNumber, context: 'running' } : {}),
      },
    });
  }
  publishProduction(auth, { machineId: machine.id });
  return getMaintenance(auth, record.id, running);
}

export async function startMaintenance(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
) {
  const r = await loadMaintenance(auth, id);
  if (r.version !== version) versionConflict('maintenance record');
  if (r.status !== 'OPEN') throw conflict('Only open maintenance can be started', 'INVALID_STATE');
  if (r.type !== 'BREAKDOWN') {
    const running = await auth.db.productionBatch.count({
      where: { machineId: r.machineId, status: 'RUNNING' },
    });
    if (running) throw conflict('Finish the batch running on this machine first', 'MACHINE_BUSY');
  }
  await auth.db.$transaction(async (tx) => {
    const res = await tx.maintenanceRecord.updateMany({
      where: { id, version },
      data: { status: 'IN_PROGRESS', startedAt: new Date(), version: { increment: 1 } },
    });
    if (res.count === 0) versionConflict('maintenance record');
    await settleMachineStatus(tx, r.machineId);
    await auditByUser(tx, auth, meta, 'maintenance.started', 'machine', r.machineId, {
      maintenanceId: id,
    });
  });
  publishProduction(auth, { machineId: r.machineId });
  return getMaintenance(auth, id);
}

export async function completeMaintenance(
  auth: AuthContext,
  id: string,
  input: z.output<typeof maintenanceCompleteSchema>,
  meta: RequestMeta,
) {
  const r = await loadMaintenance(auth, id);
  if (r.version !== input.version) versionConflict('maintenance record');
  if (!OPEN_MAINTENANCE.includes(r.status as MaintenanceStatus)) {
    throw conflict('This maintenance is already closed', 'INVALID_STATE');
  }
  const machine = await auth.db.machine.findFirstOrThrow({ where: { id: r.machineId } });
  const tz = await tenantTimezone(auth.db);
  const now = new Date();
  const completedOn = localDate(now, tz);
  // Breakdowns count from the report; planned work from when it started.
  const downFrom = r.type === 'BREAKDOWN' ? r.reportedAt : (r.startedAt ?? now);
  const cost = input.cost && dec(input.cost).gt(0) ? dec(input.cost) : null;

  await auth.db.$transaction(async (tx) => {
    const res = await tx.maintenanceRecord.updateMany({
      where: { id, version: input.version },
      data: {
        status: 'COMPLETED',
        completedAt: now,
        startedAt: r.startedAt ?? (r.type === 'BREAKDOWN' ? r.reportedAt : now),
        downtimeMinutes: minutesBetween(downFrom, now),
        resolution: input.resolution,
        performedBy: input.performedBy ?? null,
        cost,
        completedById: auth.userId,
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict('maintenance record');
    if (r.type !== 'BREAKDOWN' && machine.maintenanceIntervalDays) {
      await tx.machine.update({
        where: { id: machine.id },
        data: {
          nextMaintenanceDue: addDays(parseDateOnly(completedOn), machine.maintenanceIntervalDays),
          version: { increment: 1 },
        },
      });
    }
    await settleMachineStatus(tx, machine.id);
    let expenseNumber: string | null = null;
    if (cost) {
      expenseNumber = await nextDocumentNumber(tx, auth.tenantId, 'expense', 'EXP');
      await tx.expense.create({
        data: {
          tenantId: auth.tenantId,
          expenseNumber,
          branchId: machine.branchId,
          category: 'MAINTENANCE',
          description: `Maintenance: ${r.title} (${machine.code})`.slice(0, 255),
          amount: cost,
          expenseDate: parseDateOnly(completedOn),
          machineId: machine.id,
          maintenanceId: id,
          reference: input.performedBy ?? null,
          status: 'PENDING',
          submittedById: auth.userId,
        },
      });
    }
    await auditByUser(tx, auth, meta, 'maintenance.completed', 'machine', machine.id, {
      maintenanceId: id,
      cost: cost?.toFixed(2) ?? null,
      expenseNumber,
    });
  });
  publishProduction(auth, { machineId: machine.id });
  return getMaintenance(auth, id);
}

export async function cancelMaintenance(
  auth: AuthContext,
  id: string,
  input: z.output<typeof maintenanceCancelSchema>,
  meta: RequestMeta,
) {
  const r = await loadMaintenance(auth, id);
  if (r.version !== input.version) versionConflict('maintenance record');
  if (!OPEN_MAINTENANCE.includes(r.status as MaintenanceStatus)) {
    throw conflict('This maintenance is already closed', 'INVALID_STATE');
  }
  await auth.db.$transaction(async (tx) => {
    const res = await tx.maintenanceRecord.updateMany({
      where: { id, version: input.version },
      data: {
        status: 'CANCELLED',
        resolution: `Cancelled: ${input.reason}`.slice(0, 1000),
        completedById: auth.userId,
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict('maintenance record');
    await settleMachineStatus(tx, r.machineId);
    await auditByUser(tx, auth, meta, 'maintenance.cancelled', 'machine', r.machineId, {
      maintenanceId: id,
      reason: input.reason,
    });
  });
  publishProduction(auth, { machineId: r.machineId });
  return getMaintenance(auth, id);
}
