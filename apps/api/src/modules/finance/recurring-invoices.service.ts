/**
 * Recurring invoices: schedules that bill a customer every week, month or quarter, in arrears.
 *
 * Period n of a schedule starts n periods after its start date (months keep the start day,
 * clamped to the month's length) and is billed on the day after it ends. Billing a period drafts
 * an invoice with the schedule's fixed charges and, if chosen, the customer's delivered orders of
 * the branch not yet invoiced (delivered before the period's billing day); with `autoIssue` the
 * draft is issued at once.
 *
 * The background job has no user of its own: each schedule runs with the permissions of its
 * acting user — whoever last saved, resumed or created it — checked again at every run. If that
 * person can no longer sign in, create invoices (or issue them, for auto-issue), the period is
 * recorded as FAILED, they and the invoice approvers are told, and the run is retried later.
 *
 * Billing a period and moving the schedule to the next one happen in the invoice's own
 * transaction with a conditional update, so a period is billed once even when the job on two
 * instances, or a person pressing "bill now", race for it.
 */
import { INVOICEABLE_STATUSES, type recurringInvoiceInputSchema } from '@linenflow/shared';
import type {
  Prisma,
  RecurringFrequency,
  RecurringInvoiceStatus,
  RecurringRunStatus,
} from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import {
  addDays,
  formatDateOnly,
  localDate,
  parseDateOnly,
  zonedMidnight,
} from '../../lib/dates.js';
import { loadEntitlements } from '../../lib/entitlements.js';
import { AppError, conflict, forbidden, notFound, validationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { dec, money, round2, sum } from '../../lib/money.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { effectivePermissions } from '../../lib/permissions.js';
import { prisma } from '../../lib/prisma.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import { tenantDb, type TenantDb } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { draftInvoice, issueInvoice } from './finance.service.js';

type RecurringInput = z.output<typeof recurringInvoiceInputSchema>;

const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';
/** Most periods one run bills for a schedule (catching up after downtime); the rest wait. */
const MAX_PERIODS_PER_RUN = 13;
/** Runs shown on a schedule's page. */
const RUN_HISTORY = 24;
const JOB_META: RequestMeta = {
  ip: null,
  userAgent: 'linenflow-recurring-invoices',
  requestId: null,
};

// ── Periods ────────────────────────────────────────────────────────────────

function addMonthsClamped(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, lastDay)));
}

export function periodStart(anchor: Date, frequency: RecurringFrequency, index: number): Date {
  if (frequency === 'WEEKLY') return addDays(anchor, 7 * index);
  return addMonthsClamped(anchor, (frequency === 'QUARTERLY' ? 3 : 1) * index);
}

/** Period `index`: its first and last day, and the day it is billed (the day after it ends). */
export function period(anchor: Date, frequency: RecurringFrequency, index: number) {
  const start = periodStart(anchor, frequency, index);
  const runDate = periodStart(anchor, frequency, index + 1);
  return { start, end: addDays(runDate, -1), runDate };
}

async function workspaceTimezone(db: TenantDb): Promise<string> {
  const s = await db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  return s?.timezone ?? DEFAULT_TIMEZONE;
}

// ── Reading ────────────────────────────────────────────────────────────────

const ref = { select: { id: true, code: true, name: true } } as const;
const scheduleInclude = {
  customer: { select: { id: true, code: true, name: true, currency: true, isActive: true } },
  branch: ref,
  lines: { orderBy: { sortOrder: 'asc' } },
  runs: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, createdAt: true } },
} satisfies Prisma.RecurringInvoiceInclude;
type ScheduleRow = Prisma.RecurringInvoiceGetPayload<{ include: typeof scheduleInclude }>;

function scope(auth: AuthContext): Prisma.RecurringInvoiceWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

function toSummary(r: ScheduleRow) {
  const next = r.status === 'ENDED' ? null : period(r.startDate, r.frequency, r.periodIndex);
  const last = r.runs[0];
  return {
    id: r.id,
    name: r.name,
    customer: { id: r.customer.id, code: r.customer.code, name: r.customer.name },
    branch: r.branch,
    currency: r.customer.currency,
    frequency: r.frequency,
    status: r.status,
    startDate: formatDateOnly(r.startDate),
    endDate: r.endDate ? formatDateOnly(r.endDate) : null,
    includeOrders: r.includeOrders,
    autoIssue: r.autoIssue,
    fixedSubtotal: money(sum(r.lines.map((l) => dec(l.amount)))),
    nextPeriod: next
      ? {
          start: formatDateOnly(next.start),
          end: formatDateOnly(next.end),
          runDate: formatDateOnly(next.runDate),
        }
      : null,
    lastRun: last ? { status: last.status, createdAt: last.createdAt.toISOString() } : null,
  };
}

export async function listRecurringInvoices(
  auth: AuthContext,
  q: {
    search?: string;
    status?: RecurringInvoiceStatus;
    customerId?: string;
    page: number;
    pageSize: number;
  },
) {
  const where: Prisma.RecurringInvoiceWhereInput = {
    ...scope(auth),
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: 'insensitive' } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
            { customer: { code: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.recurringInvoice.findMany({
      where,
      include: scheduleInclude,
      orderBy: [{ status: 'asc' }, { nextRunDate: 'asc' }, { createdAt: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.recurringInvoice.count({ where }),
  ]);
  return paginated(rows.map(toSummary), total, q.page, q.pageSize);
}

async function loadSchedule(auth: AuthContext, id: string) {
  const row = await auth.db.recurringInvoice.findFirst({
    where: { id, ...scope(auth) },
    include: scheduleInclude,
  });
  if (!row) throw notFound('Recurring invoice');
  return row;
}

export async function getRecurringInvoice(auth: AuthContext, id: string) {
  const r = await loadSchedule(auth, id);
  const [actor, runs, runCount] = await Promise.all([
    auth.db.user.findFirst({ where: { id: r.actingUserId }, select: { id: true, name: true } }),
    auth.db.recurringInvoiceRun.findMany({
      where: { recurringInvoiceId: id },
      orderBy: [{ periodStart: 'desc' }],
      take: RUN_HISTORY,
      include: {
        invoice: { select: { id: true, invoiceNumber: true, status: true, total: true } },
      },
    }),
    auth.db.recurringInvoiceRun.count({ where: { recurringInvoiceId: id } }),
  ]);
  return {
    ...toSummary(r),
    notes: r.notes,
    lines: r.lines.map((l) => ({
      id: l.id,
      description: l.description,
      quantity: dec(l.quantity).toFixed(3),
      unit: l.unit === 'kg' ? ('kg' as const) : ('pcs' as const),
      unitPrice: money(l.unitPrice),
      amount: money(l.amount),
    })),
    actingUser: { id: r.actingUserId, name: actor?.name ?? '—' },
    started: r.periodIndex > 0 || runCount > 0,
    runs: runs.map((run) => ({
      id: run.id,
      periodStart: formatDateOnly(run.periodStart),
      periodEnd: formatDateOnly(run.periodEnd),
      status: run.status,
      invoice: run.invoice
        ? {
            id: run.invoice.id,
            invoiceNumber: run.invoice.invoiceNumber,
            status: run.invoice.status,
            total: money(run.invoice.total),
          }
        : null,
      orders: run.orders,
      message: run.message,
      createdAt: run.createdAt.toISOString(),
    })),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

// ── Changing schedules ─────────────────────────────────────────────────────

async function checkInput(auth: AuthContext, input: RecurringInput) {
  const customer = await auth.db.customer.findFirst({ where: { id: input.customerId } });
  if (!customer) throw validationError([{ path: 'customerId', message: 'Select a customer' }]);
  if (!customer.isActive)
    throw validationError([{ path: 'customerId', message: 'This customer is inactive' }]);
  const branch = await auth.db.branch.findFirst({
    where: { id: input.branchId, isActive: true },
    select: { id: true },
  });
  if (!branch || (!auth.allBranches && !auth.branchIds.includes(input.branchId)))
    throw validationError([{ path: 'branchId', message: 'Select a branch' }]);
  if (input.autoIssue && !auth.permissions.has('invoices.approve')) {
    throw forbidden('Issuing invoices automatically needs permission to issue invoices');
  }
}

function lineRows(tenantId: string, recurringInvoiceId: string, input: RecurringInput) {
  return input.lines.map((l, i) => {
    const quantity = dec(l.quantity);
    const unitPrice = dec(l.unitPrice);
    return {
      tenantId,
      recurringInvoiceId,
      description: l.description,
      quantity,
      unit: l.unit,
      unitPrice,
      amount: round2(quantity.times(unitPrice)),
      sortOrder: i,
    };
  });
}

function auditSummary(input: RecurringInput) {
  return {
    name: input.name,
    customerId: input.customerId,
    branchId: input.branchId,
    frequency: input.frequency,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    includeOrders: input.includeOrders,
    autoIssue: input.autoIssue,
    lines: input.lines.length,
  };
}

/** The first period to bill at or after `index` that has not ended before `today`... */
function firstOpenIndex(
  anchor: Date,
  frequency: RecurringFrequency,
  from: number,
  today: string,
): number {
  let i = from;
  while (formatDateOnly(period(anchor, frequency, i).runDate) <= today) i++;
  return i;
}

/** ENDED fields when no period at or after `index` starts by the end date, else null. */
function endedIfPast(
  anchor: Date,
  frequency: RecurringFrequency,
  index: number,
  endDate: Date | null,
) {
  if (!endDate || periodStart(anchor, frequency, index) <= endDate) return null;
  return { status: 'ENDED' as const, nextRunDate: null, endedAt: new Date() };
}

export async function createRecurringInvoice(
  auth: AuthContext,
  input: RecurringInput,
  meta: RequestMeta,
) {
  await checkInput(auth, input);
  const today = localDate(new Date(), await workspaceTimezone(auth.db));
  const earliest = formatDateOnly(addDays(parseDateOnly(today), -92));
  if (input.startDate < earliest) {
    throw validationError([
      { path: 'startDate', message: 'The start date can be at most 92 days ago' },
    ]);
  }
  const startDate = parseDateOnly(input.startDate);
  const first = period(startDate, input.frequency, 0);
  const created = await auth.db.$transaction(async (tx) => {
    const r = await tx.recurringInvoice.create({
      data: {
        tenantId: auth.tenantId,
        customerId: input.customerId,
        branchId: input.branchId,
        name: input.name,
        frequency: input.frequency,
        startDate,
        endDate: input.endDate ? parseDateOnly(input.endDate) : null,
        nextRunDate: first.runDate,
        includeOrders: input.includeOrders,
        autoIssue: input.autoIssue,
        notes: input.notes ?? null,
        actingUserId: auth.userId,
        createdById: auth.userId,
      },
    });
    await tx.recurringInvoiceLine.createMany({ data: lineRows(auth.tenantId, r.id, input) });
    await auditByUser(tx, auth, meta, 'recurring_invoice.created', 'recurring_invoice', r.id, {
      ...auditSummary(input),
    });
    return r;
  });
  return getRecurringInvoice(auth, created.id);
}

export async function updateRecurringInvoice(
  auth: AuthContext,
  id: string,
  input: RecurringInput,
  meta: RequestMeta,
) {
  const existing = await loadSchedule(auth, id);
  if (existing.status === 'ENDED')
    throw conflict('This schedule has ended and cannot be changed', 'RECURRING_ENDED');
  await checkInput(auth, input);
  const runs = await auth.db.recurringInvoiceRun.count({ where: { recurringInvoiceId: id } });
  const started = existing.periodIndex > 0 || runs > 0;
  const startDate = parseDateOnly(input.startDate);
  if (
    started &&
    (input.frequency !== existing.frequency ||
      input.startDate !== formatDateOnly(existing.startDate) ||
      input.customerId !== existing.customerId)
  ) {
    throw conflict(
      'The customer, frequency and start date cannot change once a period has been billed; end this schedule and start a new one',
      'RECURRING_STARTED',
    );
  }
  if (!started && input.startDate !== formatDateOnly(existing.startDate)) {
    const today = localDate(new Date(), await workspaceTimezone(auth.db));
    if (input.startDate < formatDateOnly(addDays(parseDateOnly(today), -92))) {
      throw validationError([
        { path: 'startDate', message: 'The start date can be at most 92 days ago' },
      ]);
    }
  }
  const endDate = input.endDate ? parseDateOnly(input.endDate) : null;
  const index = started ? existing.periodIndex : 0;
  const ended = endedIfPast(startDate, input.frequency, index, endDate);
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.recurringInvoice.updateMany({
      where: { id, status: { not: 'ENDED' }, periodIndex: existing.periodIndex },
      data: {
        customerId: input.customerId,
        branchId: input.branchId,
        name: input.name,
        frequency: input.frequency,
        startDate,
        endDate,
        periodIndex: index,
        nextRunDate: period(startDate, input.frequency, index).runDate,
        includeOrders: input.includeOrders,
        autoIssue: input.autoIssue,
        notes: input.notes ?? null,
        // Whoever saves the schedule takes responsibility for the invoices it makes.
        actingUserId: auth.userId,
        ...(ended ?? {}),
      },
    });
    if (updated.count === 0)
      throw conflict(
        'The schedule changed meanwhile; reload it and try again',
        'RECURRING_CHANGED',
      );
    await tx.recurringInvoiceLine.deleteMany({ where: { recurringInvoiceId: id } });
    await tx.recurringInvoiceLine.createMany({ data: lineRows(auth.tenantId, id, input) });
    await auditByUser(tx, auth, meta, 'recurring_invoice.updated', 'recurring_invoice', id, {
      ...auditSummary(input),
      ended: Boolean(ended),
    });
  });
  return getRecurringInvoice(auth, id);
}

export async function pauseRecurringInvoice(auth: AuthContext, id: string, meta: RequestMeta) {
  await loadSchedule(auth, id);
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.recurringInvoice.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedAt: new Date() },
    });
    if (updated.count === 0)
      throw conflict('Only an active schedule can be paused', 'RECURRING_NOT_ACTIVE');
    await auditByUser(tx, auth, meta, 'recurring_invoice.paused', 'recurring_invoice', id, null);
  });
  return getRecurringInvoice(auth, id);
}

/**
 * Resumes a paused schedule from the period that is still open: periods that ended while it was
 * paused are not billed (their delivered orders still are, on the next invoice).
 */
export async function resumeRecurringInvoice(auth: AuthContext, id: string, meta: RequestMeta) {
  const r = await loadSchedule(auth, id);
  if (r.status !== 'PAUSED')
    throw conflict('Only a paused schedule can be resumed', 'RECURRING_NOT_PAUSED');
  if (r.autoIssue && !auth.permissions.has('invoices.approve')) {
    throw forbidden('Issuing invoices automatically needs permission to issue invoices');
  }
  const today = localDate(new Date(), await workspaceTimezone(auth.db));
  const index = firstOpenIndex(r.startDate, r.frequency, r.periodIndex, today);
  const ended = endedIfPast(r.startDate, r.frequency, index, r.endDate);
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.recurringInvoice.updateMany({
      where: { id, status: 'PAUSED', periodIndex: r.periodIndex },
      data: {
        status: 'ACTIVE',
        pausedAt: null,
        periodIndex: index,
        nextRunDate: period(r.startDate, r.frequency, index).runDate,
        actingUserId: auth.userId,
        ...(ended ?? {}),
      },
    });
    if (updated.count === 0)
      throw conflict('Only a paused schedule can be resumed', 'RECURRING_NOT_PAUSED');
    await auditByUser(tx, auth, meta, 'recurring_invoice.resumed', 'recurring_invoice', id, {
      periodsSkipped: index - r.periodIndex,
      ended: Boolean(ended),
    });
  });
  return getRecurringInvoice(auth, id);
}

export async function endRecurringInvoice(auth: AuthContext, id: string, meta: RequestMeta) {
  await loadSchedule(auth, id);
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.recurringInvoice.updateMany({
      where: { id, status: { not: 'ENDED' } },
      data: { status: 'ENDED', nextRunDate: null, endedAt: new Date() },
    });
    if (updated.count === 0) throw conflict('This schedule has already ended', 'RECURRING_ENDED');
    await auditByUser(tx, auth, meta, 'recurring_invoice.ended', 'recurring_invoice', id, null);
  });
  return getRecurringInvoice(auth, id);
}

/** "Bill now": bills the periods that have ended, as the job would on its next round. */
export async function runRecurringInvoiceNow(auth: AuthContext, id: string) {
  const r = await loadSchedule(auth, id);
  if (r.status !== 'ACTIVE')
    throw conflict('Only an active schedule can bill', 'RECURRING_NOT_ACTIVE');
  await billDuePeriods(auth.tenantId, id);
  return getRecurringInvoice(auth, id);
}

// ── Billing ────────────────────────────────────────────────────────────────

/** The acting user as a request context, or why the schedule cannot run as them. */
async function actingContext(
  tenantId: string,
  userId: string,
  autoIssue: boolean,
  branchId: string,
): Promise<AuthContext | string> {
  const user = await prisma.user.findFirst({
    where: { id: userId, tenantId },
    include: {
      role: { include: { permissions: { select: { permissionKey: true } } } },
      branches: { select: { branchId: true } },
    },
  });
  if (!user || user.status !== 'ACTIVE' || user.deletedAt || user.role.audience !== 'STAFF') {
    return 'The person this schedule runs as can no longer sign in; save the schedule again to run it as yourself';
  }
  const permissions = effectivePermissions(user.role);
  if (!permissions.has('invoices.create')) {
    return 'The person this schedule runs as can no longer create invoices; save the schedule again to run it as yourself';
  }
  if (autoIssue && !permissions.has('invoices.approve')) {
    return 'The person this schedule runs as can no longer issue invoices; save the schedule again to run it as yourself';
  }
  const branchIds = user.branches.map((b) => b.branchId);
  if (branchIds.length && !branchIds.includes(branchId)) {
    return 'The person this schedule runs as no longer works at its branch; save the schedule again to run it as yourself';
  }
  const ent = await loadEntitlements(tenantId);
  if (ent.access === 'inactive') {
    return 'The workspace is read-only until its subscription is renewed';
  }
  return {
    userId: user.id,
    tenantId,
    sessionId: 'recurring-invoices',
    roleId: user.roleId,
    roleKey: user.role.key,
    roleIsProtected: user.role.isProtected,
    audience: 'STAFF',
    customerId: null,
    permissions,
    branchIds,
    allBranches: branchIds.length === 0,
    features: ent.features,
    subscriptionAccess: ent.access,
    db: tenantDb(tenantId),
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  logger.error({ err }, 'recurring invoice failed');
  return 'The invoice could not be made because of an unexpected error';
}

export interface BillingSummary {
  created: number;
  issued: number;
  skipped: number;
  failed: number;
}

/** Records a failure once per period; tells people only the first time it fails. */
async function recordFailure(
  tenantId: string,
  schedule: { id: string; name: string; actingUserId: string; branchId: string },
  p: { start: Date; end: Date },
  message: string,
) {
  const key = { recurringInvoiceId: schedule.id, periodStart: p.start };
  const existing = await prisma.recurringInvoiceRun.findUnique({
    where: { recurringInvoiceId_periodStart: key },
  });
  if (existing && existing.status !== 'FAILED') return;
  if (existing) {
    await prisma.recurringInvoiceRun.update({
      where: { id: existing.id },
      data: { message: message.slice(0, 255) },
    });
    return;
  }
  await prisma.recurringInvoiceRun.create({
    data: {
      tenantId,
      ...key,
      periodEnd: p.end,
      status: 'FAILED',
      message: message.slice(0, 255),
    },
  });
  const approvers = await usersWithPermission(tenantId, 'invoices.approve', schedule.branchId);
  const params = { schedule: schedule.name, message };
  await notifyUsers({
    tenantId,
    userIds: [schedule.actingUserId, ...approvers],
    type: 'recurring_invoice.failed',
    severity: 'warning',
    title: `Recurring invoice "${schedule.name}" could not be made`,
    body: message,
    link: `/recurring-invoices/${schedule.id}`,
    data: { params },
  });
}

/**
 * Bills every period of one schedule that has ended (up to MAX_PERIODS_PER_RUN), oldest first.
 * Stops at the first failure: that period is retried on the next run.
 */
export async function billDuePeriods(tenantId: string, id: string, now = new Date()) {
  const summary: BillingSummary = { created: 0, issued: 0, skipped: 0, failed: 0 };
  const db = tenantDb(tenantId);
  const timezone = await workspaceTimezone(db);
  const today = localDate(now, timezone);
  for (let n = 0; n < MAX_PERIODS_PER_RUN; n++) {
    const s = await db.recurringInvoice.findFirst({
      where: { id },
      include: {
        customer: { select: { name: true, currency: true, isActive: true } },
        lines: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!s || s.status !== 'ACTIVE') break;
    const index = s.periodIndex;
    const p = period(s.startDate, s.frequency, index);
    if (formatDateOnly(p.runDate) > today) break;
    const next = period(s.startDate, s.frequency, index + 1);
    const ended = endedIfPast(s.startDate, s.frequency, index, s.endDate);
    if (ended) {
      await db.recurringInvoice.updateMany({ where: { id, periodIndex: index }, data: ended });
      break;
    }
    const after = endedIfPast(s.startDate, s.frequency, index + 1, s.endDate);
    const advance = {
      periodIndex: index + 1,
      nextRunDate: after ? null : next.runDate,
      ...(after ?? {}),
    };

    const fail = async (message: string) => {
      summary.failed++;
      await recordFailure(tenantId, s, p, message);
    };
    if (!s.customer.isActive) {
      await fail('This customer is inactive');
      break;
    }
    const actor = await actingContext(tenantId, s.actingUserId, s.autoIssue, s.branchId);
    if (typeof actor === 'string') {
      await fail(actor);
      break;
    }

    // Delivered before the billing day, not yet invoiced; per-kg items must have been weighed.
    const cutoff = zonedMidnight(formatDateOnly(p.runDate), timezone);
    const candidates = s.includeOrders
      ? await db.laundryOrder.findMany({
          where: {
            customerId: s.customerId,
            branchId: s.branchId,
            currency: s.customer.currency,
            invoiceId: null,
            status: { in: [...INVOICEABLE_STATUSES] },
            OR: [
              { deliveredAt: { lt: cutoff } },
              { deliveredAt: null, completedAt: { lt: cutoff } },
            ],
          },
          select: {
            id: true,
            items: { select: { unit: true, weightKg: true } },
          },
          orderBy: { orderNumber: 'asc' },
        })
      : [];
    const unweighed = candidates.filter((o) =>
      o.items.some((i) => i.unit === 'KG' && i.weightKg === null),
    ).length;
    const orderIds = candidates
      .filter((o) => !o.items.some((i) => i.unit === 'KG' && i.weightKg === null))
      .map((o) => o.id);
    const label = `${formatDateOnly(p.start)} – ${formatDateOnly(p.end)}`;
    const leftOut = unweighed
      ? `${unweighed} delivered order(s) left out until their per-kg items are weighed`
      : null;
    const runKey = { recurringInvoiceId: id, periodStart: p.start };

    if (!orderIds.length && !s.lines.length) {
      // Nothing to bill this period: move on and say why.
      const moved = await prisma.$transaction(async (tx) => {
        const u = await tx.recurringInvoice.updateMany({
          where: { id, tenantId, periodIndex: index, status: 'ACTIVE' },
          data: advance,
        });
        if (u.count === 0) return false;
        await tx.recurringInvoiceRun.upsert({
          where: { recurringInvoiceId_periodStart: runKey },
          create: {
            tenantId,
            ...runKey,
            periodEnd: p.end,
            status: 'SKIPPED',
            message: leftOut ?? 'No delivered orders to bill in this period',
          },
          update: {
            status: 'SKIPPED',
            message: leftOut ?? 'No delivered orders to bill in this period',
          },
        });
        await auditByUser(tx, actor, JOB_META, 'recurring_invoice.run', 'recurring_invoice', id, {
          period: label,
          status: 'SKIPPED',
        });
        return true;
      });
      if (moved) summary.skipped++;
      continue;
    }

    let invoiceId: string;
    try {
      invoiceId = await draftInvoice(
        actor,
        {
          customerId: s.customerId,
          orderIds,
          branchId: s.branchId,
          extraLines: s.lines.map((l) => ({
            description: `${l.description} (${label})`.slice(0, 255),
            quantity: dec(l.quantity),
            unit: l.unit === 'kg' ? 'kg' : 'pcs',
            unitPrice: dec(l.unitPrice),
          })),
          notes: [`Billing period ${label}`, s.notes].filter(Boolean).join('\n').slice(0, 1000),
          audit: { recurringInvoiceId: id, period: label },
          onCreated: async (tx, newId) => {
            const u = await tx.recurringInvoice.updateMany({
              where: { id, periodIndex: index, status: 'ACTIVE' },
              data: advance,
            });
            // Someone else billed or paused it meanwhile: roll this invoice back.
            if (u.count === 0)
              throw conflict('This period has already been billed', 'RECURRING_ALREADY_BILLED');
            await tx.recurringInvoiceRun.upsert({
              where: { recurringInvoiceId_periodStart: runKey },
              create: {
                tenantId,
                ...runKey,
                periodEnd: p.end,
                status: 'CREATED',
                invoiceId: newId,
                orders: orderIds.length,
                message: leftOut,
              },
              update: {
                status: 'CREATED',
                invoiceId: newId,
                orders: orderIds.length,
                message: leftOut,
              },
            });
            await auditByUser(
              tx,
              actor,
              JOB_META,
              'recurring_invoice.run',
              'recurring_invoice',
              id,
              { period: label, status: 'CREATED', invoiceId: newId, orders: orderIds.length },
            );
          },
        },
        JOB_META,
      );
    } catch (err) {
      if (err instanceof AppError && err.code === 'RECURRING_ALREADY_BILLED') break;
      await fail(errorMessage(err));
      break;
    }
    summary.created++;

    let status: RecurringRunStatus = 'CREATED';
    if (s.autoIssue) {
      try {
        await issueInvoice(actor, invoiceId, {}, JOB_META);
        status = 'ISSUED';
        summary.issued++;
        await prisma.recurringInvoiceRun.update({
          where: { recurringInvoiceId_periodStart: runKey },
          data: { status },
        });
      } catch (err) {
        const message = `Left as a draft: ${errorMessage(err)}`.slice(0, 255);
        await prisma.recurringInvoiceRun.update({
          where: { recurringInvoiceId_periodStart: runKey },
          data: { message },
        });
      }
    }
    if (status === 'CREATED') {
      const approvers = await usersWithPermission(tenantId, 'invoices.approve', s.branchId);
      const params = { customer: s.customer.name, schedule: s.name, period: label };
      await notifyUsers({
        tenantId,
        userIds: approvers,
        type: 'recurring_invoice.drafted',
        title: `Draft invoice for ${s.customer.name} is ready to review`,
        body: `${s.name} · ${label}`,
        link: `/invoices/${invoiceId}`,
        data: { params },
      });
    }
  }
  return summary;
}

/** The job: bills every active schedule whose next billing day has come, in every workspace. */
export async function runRecurringInvoices(now = new Date()): Promise<BillingSummary> {
  const total: BillingSummary = { created: 0, issued: 0, skipped: 0, failed: 0 };
  // Billing days are workspace calendar days; a day ahead of UTC covers every time zone, and
  // billDuePeriods checks each schedule against its own workspace's today.
  const horizon = addDays(parseDateOnly(formatDateOnly(now)), 1);
  const due = await prisma.recurringInvoice.findMany({
    where: { status: 'ACTIVE', nextRunDate: { lte: horizon } },
    select: { id: true, tenantId: true },
    orderBy: { nextRunDate: 'asc' },
    take: 500,
  });
  for (const s of due) {
    try {
      const r = await billDuePeriods(s.tenantId, s.id, now);
      total.created += r.created;
      total.issued += r.issued;
      total.skipped += r.skipped;
      total.failed += r.failed;
    } catch (err) {
      logger.error({ err, recurringInvoiceId: s.id }, 'recurring invoice schedule failed');
      total.failed++;
    }
  }
  return total;
}
