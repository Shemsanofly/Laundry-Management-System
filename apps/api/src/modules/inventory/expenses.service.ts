/** Operating expenses (TZS) with an approval step, and utility meter readings. */
import type {
  expenseInputSchema,
  expenseUpdateSchema,
  utilityReadingInputSchema,
  ExpenseCategory,
  ExpenseStatus,
  UtilityType,
} from '@linenflow/shared';
import { UTILITY_UNITS } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { branchFilter, canUseBranch, requireBranch } from '../../lib/branch-access.js';
import { formatDateOnly, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { dec, ZERO } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import {
  amount,
  branchRef,
  personOf,
  staleVersion,
  tenantToday,
  userNames,
} from './inventory.common.js';

// ── Expenses ───────────────────────────────────────────────────────────────

/**
 * Branch-restricted users see expenses of their branches. Expenses with no branch are
 * workspace-wide overheads (rent, salaries …): only users with access to all branches, or who
 * can approve expenses, see them.
 */
function expenseScope(auth: AuthContext): Prisma.ExpenseWhereInput {
  if (auth.allBranches) return {};
  const mine: Prisma.ExpenseWhereInput = { branchId: { in: auth.branchIds } };
  return auth.permissions.has('expenses.approve') ? { OR: [mine, { branchId: null }] } : mine;
}

const expenseInclude = {
  branch: branchRef,
  supplier: { select: { id: true, code: true, name: true } },
  machine: { select: { id: true, code: true, name: true } },
} satisfies Prisma.ExpenseInclude;
type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

function toExpenseDto(e: ExpenseRow, names: Map<string, { id: string; name: string }>) {
  return {
    id: e.id,
    expenseNumber: e.expenseNumber,
    category: e.category,
    description: e.description,
    amount: amount(e.amount),
    currency: 'TZS' as const,
    expenseDate: formatDateOnly(e.expenseDate),
    branch: e.branch,
    supplier: e.supplier,
    machine: e.machine,
    maintenanceId: e.maintenanceId,
    isLinked: e.maintenanceId !== null,
    paymentMethod: e.paymentMethod,
    reference: e.reference,
    notes: e.notes,
    status: e.status,
    submittedBy: personOf(names, e.submittedById),
    approvedBy: personOf(names, e.approvedById),
    approvedAt: e.approvedAt?.toISOString() ?? null,
    rejectionReason: e.rejectionReason,
    version: e.version,
    createdAt: e.createdAt.toISOString(),
  };
}

async function toExpenseDtos(auth: AuthContext, rows: ExpenseRow[]) {
  const names = await userNames(
    auth.db,
    rows.flatMap((r) => [r.submittedById, r.approvedById]),
  );
  return rows.map((r) => toExpenseDto(r, names));
}

export interface ExpenseFilters {
  search?: string;
  status?: ExpenseStatus;
  category?: ExpenseCategory;
  branchId?: string;
  supplierId?: string;
  from?: string;
  to?: string;
}

function expenseWhere(auth: AuthContext, q: ExpenseFilters): Prisma.ExpenseWhereInput {
  return {
    AND: [
      expenseScope(auth),
      q.status ? { status: q.status } : {},
      q.category ? { category: q.category } : {},
      q.branchId ? { branchId: q.branchId } : {},
      q.supplierId ? { supplierId: q.supplierId } : {},
      q.search
        ? {
            OR: [
              { expenseNumber: { contains: q.search, mode: 'insensitive' } },
              { description: { contains: q.search, mode: 'insensitive' } },
              { reference: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {},
      q.from || q.to
        ? {
            expenseDate: {
              ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
              ...(q.to ? { lte: parseDateOnly(q.to) } : {}),
            },
          }
        : {},
    ],
  };
}

export async function listExpenses(
  auth: AuthContext,
  q: ExpenseFilters & { page: number; pageSize: number },
) {
  const where = expenseWhere(auth, q);
  const [rows, total, all, approved] = await Promise.all([
    auth.db.expense.findMany({
      where,
      include: expenseInclude,
      orderBy: [{ expenseDate: 'desc' }, { expenseNumber: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.expense.count({ where }),
    auth.db.expense.aggregate({ where, _sum: { amount: true } }),
    auth.db.expense.aggregate({
      where: { AND: [where, { status: 'APPROVED' }] },
      _sum: { amount: true },
    }),
  ]);
  return {
    ...paginated(await toExpenseDtos(auth, rows), total, q.page, q.pageSize),
    totals: {
      amount: amount(all._sum.amount ?? ZERO),
      approved: amount(approved._sum.amount ?? ZERO),
    },
  };
}

async function loadExpense(
  auth: AuthContext,
  id: string,
  db: AuthContext['db'] | TenantTx = auth.db,
) {
  const e = await db.expense.findFirst({ where: { AND: [{ id }, expenseScope(auth)] } });
  if (!e) throw notFound('Expense');
  return e;
}

export async function getExpense(auth: AuthContext, id: string) {
  const e = await auth.db.expense.findFirst({
    where: { AND: [{ id }, expenseScope(auth)] },
    include: expenseInclude,
  });
  if (!e) throw notFound('Expense');
  return (await toExpenseDtos(auth, [e]))[0]!;
}

/** Validates the optional links of an expense and the branch rules for the caller. */
async function checkLinks(
  auth: AuthContext,
  v: { branchId?: string | null; supplierId?: string | null; machineId?: string | null },
) {
  if (v.branchId) await requireBranch(auth, v.branchId, { active: false });
  else if (v.branchId === null && !auth.allBranches && !auth.permissions.has('expenses.approve')) {
    throw badRequest('Choose the branch this expense belongs to', [
      { path: 'branchId', message: 'Required' },
    ]);
  }
  if (v.supplierId) {
    const s = await auth.db.supplier.findFirst({ where: { id: v.supplierId } });
    if (!s) throw badRequest('Unknown supplier', [{ path: 'supplierId', message: 'Not found' }]);
  }
  if (v.machineId) {
    const m = await auth.db.machine.findFirst({ where: { id: v.machineId } });
    if (!m || !canUseBranch(auth, m.branchId))
      throw badRequest('Unknown machine', [{ path: 'machineId', message: 'Not found' }]);
    if (v.branchId && m.branchId !== v.branchId) {
      throw badRequest('The machine belongs to another branch', [
        { path: 'machineId', message: 'Choose a machine of the same branch' },
      ]);
    }
  }
}

async function checkDate(auth: AuthContext, date: string) {
  if (date > (await tenantToday(auth))) {
    throw badRequest('The expense date cannot be in the future', [
      { path: 'expenseDate', message: 'Cannot be in the future' },
    ]);
  }
}

export async function createExpense(
  auth: AuthContext,
  input: z.output<typeof expenseInputSchema>,
  meta: RequestMeta,
) {
  await checkDate(auth, input.expenseDate);
  const links = {
    branchId: input.branchId ?? null,
    supplierId: input.supplierId ?? null,
    machineId: input.machineId ?? null,
  };
  await checkLinks(auth, links);
  const e = await auth.db.$transaction(async (tx) => {
    const expenseNumber = await nextDocumentNumber(tx, auth.tenantId, 'expense', 'EXP');
    const created = await tx.expense.create({
      data: {
        tenantId: auth.tenantId,
        expenseNumber,
        category: input.category,
        description: input.description,
        amount: dec(input.amount),
        expenseDate: parseDateOnly(input.expenseDate),
        ...links,
        paymentMethod: input.paymentMethod ?? null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        submittedById: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'expense.created', 'expense', created.id, {
      expenseNumber,
      category: created.category,
      amount: input.amount,
    });
    return created;
  });
  const approvers = (
    await usersWithPermission(auth.tenantId, 'expenses.approve', e.branchId ?? undefined)
  ).filter((u) => u !== auth.userId);
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds: approvers,
    type: 'expense.submitted',
    title: `Expense ${e.expenseNumber} needs approval`,
    body: `${e.description} · TZS ${amount(e.amount)}`,
    link: `/expenses?expense=${e.id}`,
    data: { expenseId: e.id },
    params: { expense: e.expenseNumber, description: e.description, amount: amount(e.amount) },
  });
  return getExpense(auth, e.id);
}

async function lockExpense(tx: TenantTx, auth: AuthContext, id: string, version: number) {
  await tx.$queryRaw`SELECT id FROM "Expense" WHERE "tenantId" = ${auth.tenantId} AND id = ${id} FOR UPDATE`;
  const e = await loadExpense(auth, id, tx);
  if (e.version !== version) staleVersion('expense');
  return e;
}

export async function updateExpense(
  auth: AuthContext,
  id: string,
  input: z.output<typeof expenseUpdateSchema>,
  meta: RequestMeta,
) {
  const current = await loadExpense(auth, id);
  if (current.maintenanceId) {
    const locked = (['amount', 'category', 'machineId'] as const).filter(
      (k) => input[k] !== undefined,
    );
    if (locked.length) {
      throw conflict(
        'Amount, category and machine of a maintenance cost are set on the maintenance job',
        'EXPENSE_LINKED',
      );
    }
  }
  if (input.expenseDate) await checkDate(auth, input.expenseDate);
  await checkLinks(auth, {
    branchId: input.branchId,
    supplierId: input.supplierId,
    machineId: input.machineId,
  });
  // A machine must stay at the expense's branch.
  if (input.machineId === undefined && input.branchId && current.machineId) {
    await checkLinks(auth, { branchId: input.branchId, machineId: current.machineId });
  }
  await auth.db.$transaction(async (tx) => {
    const e = await lockExpense(tx, auth, id, input.version);
    if (e.status === 'APPROVED')
      throw conflict('Approved expenses cannot be edited', 'EXPENSE_APPROVED');
    const { version: _v, ...fields } = input;
    await tx.expense.update({
      where: { id },
      data: {
        ...fields,
        ...(fields.amount !== undefined ? { amount: dec(fields.amount) } : {}),
        ...(fields.expenseDate ? { expenseDate: parseDateOnly(fields.expenseDate) } : {}),
        // Editing a rejected expense resubmits it.
        status: 'PENDING',
        rejectionReason: null,
        version: { increment: 1 },
      },
    });
    await auditByUser(tx, auth, meta, 'expense.updated', 'expense', id, {
      fields: Object.keys(fields),
      resubmitted: e.status === 'REJECTED',
    });
  });
  return getExpense(auth, id);
}

export async function decideExpense(
  auth: AuthContext,
  id: string,
  decision: { version: number; approve: boolean; reason?: string },
  meta: RequestMeta,
) {
  await auth.db.$transaction(async (tx) => {
    const e = await lockExpense(tx, auth, id, decision.version);
    if (e.status !== 'PENDING')
      throw conflict('Only pending expenses can be approved or rejected', 'EXPENSE_NOT_PENDING');
    await tx.expense.update({
      where: { id },
      data: decision.approve
        ? {
            status: 'APPROVED',
            approvedById: auth.userId,
            approvedAt: new Date(),
            version: { increment: 1 },
          }
        : { status: 'REJECTED', rejectionReason: decision.reason, version: { increment: 1 } },
    });
    await auditByUser(
      tx,
      auth,
      meta,
      decision.approve ? 'expense.approved' : 'expense.rejected',
      'expense',
      id,
      {
        expenseNumber: e.expenseNumber,
        amount: e.amount.toString(),
        reason: decision.reason ?? null,
      },
    );
  });
  const e = await getExpense(auth, id);
  if (e.submittedBy && e.submittedBy.id !== auth.userId) {
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: [e.submittedBy.id],
      type: decision.approve ? 'expense.approved' : 'expense.rejected',
      severity: decision.approve ? 'success' : 'warning',
      title: `Expense ${e.expenseNumber} ${decision.approve ? 'approved' : 'rejected'}`,
      body: decision.reason ?? e.description,
      link: `/expenses?expense=${e.id}`,
      data: { expenseId: e.id },
      params: { expense: e.expenseNumber, note: decision.reason ?? e.description },
    });
  }
  return e;
}

export async function deleteExpense(auth: AuthContext, id: string, meta: RequestMeta) {
  const e = await loadExpense(auth, id);
  if (e.status === 'APPROVED')
    throw conflict('Approved expenses cannot be deleted', 'EXPENSE_APPROVED');
  if (e.maintenanceId) throw conflict('This cost belongs to a maintenance job', 'EXPENSE_LINKED');
  await auth.db.$transaction(async (tx) => {
    await tx.expense.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'expense.deleted', 'expense', id, {
      expenseNumber: e.expenseNumber,
      amount: e.amount.toString(),
    });
  });
}

/** Rows for the CSV export (capped). */
export async function exportExpenses(auth: AuthContext, q: ExpenseFilters) {
  const rows = await auth.db.expense.findMany({
    where: expenseWhere(auth, q),
    include: expenseInclude,
    orderBy: [{ expenseDate: 'desc' }, { expenseNumber: 'desc' }],
    take: 10_000,
  });
  return toExpenseDtos(auth, rows);
}

// ── Utility meter readings ─────────────────────────────────────────────────

const readingInclude = { branch: branchRef } satisfies Prisma.UtilityReadingInclude;
type ReadingRow = Prisma.UtilityReadingGetPayload<{ include: typeof readingInclude }>;
const DAY_MS = 86_400_000;

function withConsumption(rows: ReadingRow[]) {
  // rows sorted by branch, type, date ascending
  const last = new Map<string, ReadingRow>();
  return rows.map((r) => {
    const key = `${r.branchId}:${r.type}`;
    const prev = last.get(key);
    last.set(key, r);
    return {
      row: r,
      consumption: prev ? dec(r.meterValue).minus(prev.meterValue) : null,
      days: prev
        ? Math.round((r.readingDate.getTime() - prev.readingDate.getTime()) / DAY_MS)
        : null,
    };
  });
}

async function readingsUpTo(
  auth: AuthContext,
  q: { branchId?: string; type?: UtilityType; to?: string },
) {
  return auth.db.utilityReading.findMany({
    where: {
      ...branchFilter(auth),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.to ? { readingDate: { lte: parseDateOnly(q.to) } } : {}),
    },
    include: readingInclude,
    orderBy: [{ branchId: 'asc' }, { type: 'asc' }, { readingDate: 'asc' }],
    take: 20_000,
  });
}

export async function listReadings(
  auth: AuthContext,
  q: { branchId?: string; type?: UtilityType; from?: string; to?: string },
) {
  const rows = withConsumption(await readingsUpTo(auth, q)).filter(
    (r) => !q.from || formatDateOnly(r.row.readingDate) >= q.from,
  );
  const names = await userNames(
    auth.db,
    rows.map((r) => r.row.createdById),
  );
  return {
    data: rows
      .map(({ row, consumption, days }) => ({
        id: row.id,
        branch: row.branch,
        type: row.type,
        unit: UTILITY_UNITS[row.type],
        readingDate: formatDateOnly(row.readingDate),
        meterValue: dec(row.meterValue).toFixed(2),
        consumption: consumption ? consumption.toFixed(2) : null,
        daysSincePrevious: days,
        notes: row.notes,
        createdBy: personOf(names, row.createdById),
        createdAt: row.createdAt.toISOString(),
      }))
      .reverse(),
  };
}

export async function readingSummary(
  auth: AuthContext,
  q: { branchId?: string; from: string; to: string },
) {
  if (q.from > q.to) throw badRequest('The start date must be before the end date');
  const rows = withConsumption(await readingsUpTo(auth, q)).filter(
    (r) => formatDateOnly(r.row.readingDate) >= q.from && r.consumption !== null,
  );
  const groups = new Map<
    string,
    { branch: ReadingRow['branch']; type: UtilityType; total: Prisma.Decimal; readings: number }
  >();
  for (const r of rows) {
    const key = `${r.row.branchId}:${r.row.type}`;
    const g = groups.get(key) ?? {
      branch: r.row.branch,
      type: r.row.type,
      total: ZERO,
      readings: 0,
    };
    groups.set(key, { ...g, total: g.total.plus(r.consumption!), readings: g.readings + 1 });
  }
  return {
    from: q.from,
    to: q.to,
    source: 'MEASURED' as const,
    rows: [...groups.values()].map((g) => ({
      branch: g.branch,
      type: g.type,
      unit: UTILITY_UNITS[g.type],
      consumption: g.total.toFixed(2),
      readings: g.readings,
    })),
  };
}

export async function createReading(
  auth: AuthContext,
  input: z.output<typeof utilityReadingInputSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId, { active: false });
  if (input.readingDate > (await tenantToday(auth))) {
    throw badRequest('The reading date cannot be in the future', [
      { path: 'readingDate', message: 'Cannot be in the future' },
    ]);
  }
  const date = parseDateOnly(input.readingDate);
  const value = dec(input.meterValue);
  try {
    const created = await auth.db.$transaction(async (tx) => {
      const meter = { branchId: input.branchId, type: input.type };
      const [prev, next] = await Promise.all([
        tx.utilityReading.findFirst({
          where: { ...meter, readingDate: { lt: date } },
          orderBy: { readingDate: 'desc' },
        }),
        tx.utilityReading.findFirst({
          where: { ...meter, readingDate: { gt: date } },
          orderBy: { readingDate: 'asc' },
        }),
      ]);
      if (prev && value.lt(prev.meterValue)) {
        throw conflict(
          `The meter read ${dec(prev.meterValue).toFixed(2)} on ${formatDateOnly(prev.readingDate)}; a later reading cannot be lower`,
          'METER_OUT_OF_ORDER',
        );
      }
      if (next && value.gt(next.meterValue)) {
        throw conflict(
          `The meter read ${dec(next.meterValue).toFixed(2)} on ${formatDateOnly(next.readingDate)}; an earlier reading cannot be higher`,
          'METER_OUT_OF_ORDER',
        );
      }
      const r = await tx.utilityReading.create({
        data: {
          tenantId: auth.tenantId,
          branchId: input.branchId,
          type: input.type,
          readingDate: date,
          meterValue: value,
          notes: input.notes ?? null,
          createdById: auth.userId,
        },
      });
      await auditByUser(tx, auth, meta, 'utility_reading.created', 'utility_reading', r.id, {
        branchId: input.branchId,
        type: input.type,
        readingDate: input.readingDate,
        meterValue: input.meterValue,
      });
      return r;
    });
    const list = await listReadings(auth, {
      branchId: input.branchId,
      type: input.type,
      from: input.readingDate,
      to: input.readingDate,
    });
    return list.data.find((r) => r.id === created.id)!;
  } catch (err) {
    if (isUniqueViolation(err))
      throw conflict('There is already a reading for this meter on that date', 'READING_EXISTS');
    throw err;
  }
}

export async function deleteReading(auth: AuthContext, id: string, meta: RequestMeta) {
  const r = await auth.db.utilityReading.findFirst({ where: { id, ...branchFilter(auth) } });
  if (!r) throw notFound('Meter reading');
  const later = await auth.db.utilityReading.count({
    where: { branchId: r.branchId, type: r.type, readingDate: { gt: r.readingDate } },
  });
  if (later)
    throw conflict('Only the latest reading of a meter can be deleted', 'READING_NOT_LATEST');
  if (!canUseBranch(auth, r.branchId)) throw forbidden();
  await auth.db.$transaction(async (tx) => {
    await tx.utilityReading.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'utility_reading.deleted', 'utility_reading', id, {
      branchId: r.branchId,
      type: r.type,
      readingDate: formatDateOnly(r.readingDate),
      meterValue: r.meterValue.toString(),
    });
  });
}
