/** Shift scheduling and supervisor-recorded attendance. */
import {
  LATE_GRACE_MINUTES,
  MAX_ATTENDANCE_HOURS,
  MAX_SHIFT_HOURS,
  type attendanceInputSchema,
  type attendanceUpdateSchema,
  type clockInSchema,
  type clockOutSchema,
  type ShiftStatus,
  type shiftBulkSchema,
  type shiftInputSchema,
  type shiftUpdateSchema,
} from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { branchFilter } from '../../lib/branch-access.js';
import { zonedMidnight } from '../../lib/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  assertWindow,
  branchRef,
  canSeePay,
  employeeRef,
  hours,
  loadEmployee,
  lockEmployee,
  minutesBetween,
  requireActive,
  shiftDate,
  tenantTimezone,
  type Db,
} from './people.common.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Allowed clock skew between the browser and the server for "now". */
const SKEW_MS = 2 * MINUTE;
/** How far back a clock-in or clock-out may be recorded. */
const MAX_BACKDATE_MS = 7 * 24 * HOUR;
/** A shift can be changed until 24 hours after it started; later corrections go to attendance. */
const SHIFT_EDIT_WINDOW_MS = 24 * HOUR;
/** Auto-linking a clock-in: shifts starting up to this long after the clock-in. */
const AUTO_LINK_AHEAD_MS = 2 * HOUR;

function lateMinutes(clockInAt: Date, shiftStart: Date): number {
  return Math.max(0, minutesBetween(shiftStart, clockInAt));
}

// ── Shifts ─────────────────────────────────────────────────────────────────

const shiftInclude = {
  employee: employeeRef,
  branch: branchRef,
  attendance: { select: { id: true, clockInAt: true } },
} satisfies Prisma.ShiftInclude;
type ShiftRow = Prisma.ShiftGetPayload<{ include: typeof shiftInclude }>;

function shiftStatus(s: ShiftRow, now: Date): { status: ShiftStatus; late: number | null } {
  if (s.attendance) {
    const late = lateMinutes(s.attendance.clockInAt, s.startsAt);
    return { status: late > LATE_GRACE_MINUTES ? 'LATE' : 'ATTENDED', late };
  }
  if (now < s.startsAt) return { status: 'UPCOMING', late: null };
  if (now < s.endsAt) return { status: 'IN_PROGRESS', late: null };
  return { status: 'ABSENT', late: null };
}

function isShiftEditable(s: { startsAt: Date; attendance: unknown }, now: Date) {
  return !s.attendance && s.startsAt.getTime() > now.getTime() - SHIFT_EDIT_WINDOW_MS;
}

function toShiftDto(s: ShiftRow, now = new Date()) {
  const { status, late } = shiftStatus(s, now);
  return {
    id: s.id,
    employee: s.employee,
    branch: s.branch,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    hours: hours(s.endsAt.getTime() - s.startsAt.getTime()),
    task: s.task,
    notes: s.notes,
    status,
    lateMinutes: late,
    attendanceId: s.attendance?.id ?? null,
    editable: isShiftEditable(s, now),
  };
}

function assertShiftLength(startsAt: Date, endsAt: Date) {
  if (endsAt <= startsAt) {
    throw badRequest('The shift must end after it starts', [
      { path: 'endsAt', message: 'Must be after the start' },
    ]);
  }
  if (endsAt.getTime() - startsAt.getTime() > MAX_SHIFT_HOURS * HOUR) {
    throw badRequest(`A shift can be at most ${MAX_SHIFT_HOURS} hours long`, [
      { path: 'endsAt', message: `At most ${MAX_SHIFT_HOURS} hours after the start` },
    ]);
  }
}

async function overlappingShift(
  db: Db,
  employeeId: string,
  startsAt: Date,
  endsAt: Date,
  exceptId?: string,
) {
  return db.shift.findFirst({
    where: {
      employeeId,
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
}

function overlapError(name: string, other: { startsAt: Date; endsAt: Date }): never {
  throw new AppError(
    409,
    'SHIFT_OVERLAP',
    `${name} already has a shift from ${other.startsAt.toISOString()} to ${other.endsAt.toISOString()}`,
  );
}

async function loadShift(db: Db, auth: AuthContext, id: string) {
  const s = await db.shift.findFirst({
    where: { id, ...branchFilter(auth) },
    include: shiftInclude,
  });
  if (!s) throw notFound('Shift');
  return s;
}

export interface ShiftListQuery {
  from: string;
  to: string;
  branchId?: string;
  employeeId?: string;
}

const MAX_SHIFT_ROWS = 3000;

export async function listShifts(auth: AuthContext, q: ShiftListQuery) {
  assertWindow(q.from, q.to, 62);
  const tz = await tenantTimezone(auth);
  const rows = await auth.db.shift.findMany({
    where: {
      ...branchFilter(auth),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      startsAt: { gte: zonedMidnight(q.from, tz), lt: zonedMidnight(shiftDate(q.to, 1), tz) },
    },
    include: shiftInclude,
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: MAX_SHIFT_ROWS,
  });
  const now = new Date();
  return { data: rows.map((s) => toShiftDto(s, now)) };
}

export async function getShift(auth: AuthContext, id: string) {
  return toShiftDto(await loadShift(auth.db, auth, id));
}

export async function createShift(
  auth: AuthContext,
  input: z.output<typeof shiftInputSchema>,
  meta: RequestMeta,
) {
  const employee = await loadEmployee(auth.db, auth, input.employeeId);
  requireActive(employee);
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  assertShiftLength(startsAt, endsAt);
  const shift = await auth.db.$transaction(async (tx) => {
    await lockEmployee(tx, auth, employee.id);
    const clash = await overlappingShift(tx, employee.id, startsAt, endsAt);
    if (clash) overlapError(employee.name, clash);
    const s = await tx.shift.create({
      data: {
        tenantId: auth.tenantId,
        employeeId: employee.id,
        branchId: employee.branchId,
        startsAt,
        endsAt,
        task: input.task ?? null,
        notes: input.notes ?? null,
        createdById: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'shift.created', 'shift', s.id, {
      employeeId: employee.id,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
    });
    return s;
  });
  return getShift(auth, shift.id);
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
}

/**
 * Schedules the same shift for several employees on several days, in the workspace timezone.
 * All shifts are created, or none are.
 */
export async function bulkCreateShifts(
  auth: AuthContext,
  input: z.output<typeof shiftBulkSchema>,
  meta: RequestMeta,
) {
  const tz = await tenantTimezone(auth);
  const employeeIds = [...new Set(input.employeeIds)];
  const dates = [...new Set(input.dates)].sort();
  const employees = await auth.db.employee.findMany({
    where: { id: { in: employeeIds }, ...branchFilter(auth) },
  });
  if (employees.length !== employeeIds.length) throw notFound('Employee');
  for (const e of employees) requireActive(e);

  const start = minutesOf(input.startTime);
  let end = minutesOf(input.endTime);
  if (end <= start) end += 24 * 60;
  if (end - start > MAX_SHIFT_HOURS * 60) {
    throw badRequest(`A shift can be at most ${MAX_SHIFT_HOURS} hours long`, [
      { path: 'endTime', message: `At most ${MAX_SHIFT_HOURS} hours after the start` },
    ]);
  }

  const planned = employees.flatMap((e) =>
    dates.map((date) => {
      const midnight = zonedMidnight(date, tz).getTime();
      return {
        employee: e,
        date,
        startsAt: new Date(midnight + start * MINUTE),
        endsAt: new Date(midnight + end * MINUTE),
      };
    }),
  );

  const ids = await auth.db.$transaction(
    async (tx) => {
      for (const e of employees) await lockEmployee(tx, auth, e.id);
      for (const p of planned) {
        const clash = await overlappingShift(tx, p.employee.id, p.startsAt, p.endsAt);
        if (clash) {
          throw new AppError(
            409,
            'SHIFT_OVERLAP',
            `${p.employee.name} already has a shift that overlaps ${p.date}. No shifts were created.`,
            [{ path: 'employeeIds', message: `${p.employee.name} · ${p.date}` }],
          );
        }
      }
      const created: string[] = [];
      for (const p of planned) {
        const s = await tx.shift.create({
          data: {
            tenantId: auth.tenantId,
            employeeId: p.employee.id,
            branchId: p.employee.branchId,
            startsAt: p.startsAt,
            endsAt: p.endsAt,
            task: input.task ?? null,
            notes: input.notes ?? null,
            createdById: auth.userId,
          },
        });
        created.push(s.id);
      }
      await auditByUser(tx, auth, meta, 'shift.bulk_created', 'shift', '-', {
        employees: employeeIds.length,
        dates,
        startTime: input.startTime,
        endTime: input.endTime,
        created: created.length,
      });
      return created;
    },
    { timeout: 20_000 },
  );

  const rows = await auth.db.shift.findMany({
    where: { id: { in: ids } },
    include: shiftInclude,
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  const now = new Date();
  return { data: rows.map((s) => toShiftDto(s, now)) };
}

function assertEditable(s: ShiftRow) {
  if (s.attendance) {
    throw conflict(
      'Attendance has been recorded for this shift. Correct the attendance record instead.',
      'SHIFT_ATTENDED',
    );
  }
  if (!isShiftEditable(s, new Date())) {
    throw conflict(
      'This shift started more than 24 hours ago and can no longer be changed.',
      'SHIFT_LOCKED',
    );
  }
}

export async function updateShift(
  auth: AuthContext,
  id: string,
  input: z.output<typeof shiftUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadShift(auth.db, auth, id);
  assertEditable(before);
  const startsAt = input.startsAt ? new Date(input.startsAt) : before.startsAt;
  const endsAt = input.endsAt ? new Date(input.endsAt) : before.endsAt;
  assertShiftLength(startsAt, endsAt);
  await auth.db.$transaction(async (tx) => {
    await lockEmployee(tx, auth, before.employeeId);
    const fresh = await loadShift(tx, auth, id);
    assertEditable(fresh);
    const clash = await overlappingShift(tx, before.employeeId, startsAt, endsAt, id);
    if (clash) overlapError(before.employee.name, clash);
    await tx.shift.update({
      where: { id },
      data: {
        startsAt,
        endsAt,
        ...(input.task !== undefined ? { task: input.task } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });
    await auditByUser(tx, auth, meta, 'shift.updated', 'shift', id, {
      startsAt: { from: before.startsAt.toISOString(), to: startsAt.toISOString() },
      endsAt: { from: before.endsAt.toISOString(), to: endsAt.toISOString() },
      ...(input.task !== undefined ? { task: { from: before.task, to: input.task } } : {}),
    });
  });
  return getShift(auth, id);
}

export async function deleteShift(auth: AuthContext, id: string, meta: RequestMeta) {
  const s = await loadShift(auth.db, auth, id);
  assertEditable(s);
  await auth.db.$transaction(async (tx) => {
    const fresh = await loadShift(tx, auth, id);
    assertEditable(fresh);
    await tx.shift.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'shift.deleted', 'shift', id, {
      employeeId: s.employeeId,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
    });
  });
}

// ── Attendance ─────────────────────────────────────────────────────────────

const attendanceInclude = {
  employee: employeeRef,
  branch: branchRef,
  shift: { select: { id: true, startsAt: true, endsAt: true, task: true } },
} satisfies Prisma.AttendanceRecordInclude;
type AttendanceRow = Prisma.AttendanceRecordGetPayload<{ include: typeof attendanceInclude }>;

function toAttendanceDto(a: AttendanceRow, users: Map<string, string>) {
  return {
    id: a.id,
    employee: a.employee,
    branch: a.branch,
    clockInAt: a.clockInAt.toISOString(),
    clockOutAt: a.clockOutAt?.toISOString() ?? null,
    hours: a.clockOutAt ? hours(a.clockOutAt.getTime() - a.clockInAt.getTime()) : null,
    shift: a.shift
      ? {
          id: a.shift.id,
          startsAt: a.shift.startsAt.toISOString(),
          endsAt: a.shift.endsAt.toISOString(),
          task: a.shift.task,
        }
      : null,
    lateMinutes: a.shift ? lateMinutes(a.clockInAt, a.shift.startsAt) : null,
    notes: a.notes,
    recordedBy:
      a.recordedById && users.has(a.recordedById)
        ? { id: a.recordedById, name: users.get(a.recordedById)! }
        : null,
    createdAt: a.createdAt.toISOString(),
  };
}

async function userNames(auth: AuthContext, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!unique.length) return new Map<string, string>();
  const users = await auth.db.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name]));
}

async function loadAttendance(db: Db, auth: AuthContext, id: string) {
  const a = await db.attendanceRecord.findFirst({
    where: { id, ...branchFilter(auth) },
    include: attendanceInclude,
  });
  if (!a) throw notFound('Attendance record');
  return a;
}

export async function getAttendance(auth: AuthContext, id: string) {
  const a = await loadAttendance(auth.db, auth, id);
  return toAttendanceDto(a, await userNames(auth, [a.recordedById]));
}

function assertNotFuture(at: Date, path: string) {
  if (at.getTime() > Date.now() + SKEW_MS) {
    throw badRequest('The time cannot be in the future', [{ path, message: 'In the future' }]);
  }
}

function assertRecentEnough(at: Date, path: string) {
  if (at.getTime() < Date.now() - MAX_BACKDATE_MS) {
    throw badRequest('Use a manual attendance record for times more than 7 days ago', [
      { path, message: 'More than 7 days ago' },
    ]);
  }
}

function assertSpan(clockInAt: Date, clockOutAt: Date) {
  if (clockOutAt <= clockInAt) {
    throw badRequest('Clock-out must be after clock-in', [
      { path: 'clockOutAt', message: 'Must be after clock-in' },
    ]);
  }
  if (clockOutAt.getTime() - clockInAt.getTime() > MAX_ATTENDANCE_HOURS * HOUR) {
    throw badRequest(`Clock-out must be within ${MAX_ATTENDANCE_HOURS} hours of clock-in`, [
      { path: 'clockOutAt', message: `At most ${MAX_ATTENDANCE_HOURS} hours after clock-in` },
    ]);
  }
}

/** Another record of the employee overlapping [from, to) (an open record runs to infinity). */
async function overlappingAttendance(
  tx: TenantTx,
  employeeId: string,
  from: Date,
  to: Date | null,
  exceptId?: string,
) {
  return tx.attendanceRecord.findFirst({
    where: {
      employeeId,
      ...(exceptId ? { id: { not: exceptId } } : {}),
      ...(to ? { clockInAt: { lt: to } } : {}),
      OR: [{ clockOutAt: null }, { clockOutAt: { gt: from } }],
    },
  });
}

function attendanceOverlap(): never {
  throw new AppError(
    409,
    'ATTENDANCE_OVERLAP',
    'This overlaps another attendance record for the employee',
  );
}

async function checkShiftForAttendance(
  tx: TenantTx,
  employeeId: string,
  shiftId: string,
  exceptAttendanceId?: string,
) {
  const shift = await tx.shift.findFirst({
    where: { id: shiftId, employeeId },
    include: { attendance: { select: { id: true } } },
  });
  if (!shift) {
    throw badRequest('Shift not found for this employee', [
      { path: 'shiftId', message: 'Not a shift of this employee' },
    ]);
  }
  if (shift.attendance && shift.attendance.id !== exceptAttendanceId) {
    throw conflict('Attendance is already recorded for this shift', 'SHIFT_ALREADY_ATTENDED');
  }
  return shift;
}

/** The shift a clock-in belongs to: one covering the time, else the nearest starting soon. */
async function matchShift(tx: TenantTx, employeeId: string, at: Date) {
  const candidates = await tx.shift.findMany({
    where: {
      employeeId,
      attendance: { is: null },
      startsAt: { lte: new Date(at.getTime() + AUTO_LINK_AHEAD_MS) },
      endsAt: { gt: at },
    },
    orderBy: { startsAt: 'asc' },
    take: 5,
  });
  if (!candidates.length) return null;
  const covering = candidates.filter((s) => s.startsAt <= at);
  if (covering.length) return covering[covering.length - 1]!;
  return candidates[0]!;
}

export async function clockIn(
  auth: AuthContext,
  input: z.output<typeof clockInSchema>,
  meta: RequestMeta,
) {
  const employee = await loadEmployee(auth.db, auth, input.employeeId);
  requireActive(employee);
  const at = input.at ? new Date(input.at) : new Date();
  assertNotFuture(at, 'at');
  assertRecentEnough(at, 'at');
  const record = await auth.db.$transaction(async (tx) => {
    await lockEmployee(tx, auth, employee.id);
    const open = await tx.attendanceRecord.findFirst({
      where: { employeeId: employee.id, clockOutAt: null },
    });
    if (open) {
      throw conflict(`${employee.name} is already clocked in`, 'ALREADY_CLOCKED_IN');
    }
    if (await overlappingAttendance(tx, employee.id, at, null)) attendanceOverlap();
    const shift = input.shiftId
      ? await checkShiftForAttendance(tx, employee.id, input.shiftId)
      : await matchShift(tx, employee.id, at);
    const a = await tx.attendanceRecord.create({
      data: {
        tenantId: auth.tenantId,
        employeeId: employee.id,
        branchId: employee.branchId,
        shiftId: shift?.id ?? null,
        clockInAt: at,
        notes: input.notes ?? null,
        recordedById: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'attendance.clock_in', 'attendance', a.id, {
      employeeId: employee.id,
      clockInAt: at.toISOString(),
      shiftId: a.shiftId,
    });
    return a;
  });
  return getAttendance(auth, record.id);
}

export async function clockOut(
  auth: AuthContext,
  id: string,
  input: z.output<typeof clockOutSchema>,
  meta: RequestMeta,
) {
  const before = await loadAttendance(auth.db, auth, id);
  const at = input.at ? new Date(input.at) : new Date();
  assertNotFuture(at, 'at');
  await auth.db.$transaction(async (tx) => {
    await lockEmployee(tx, auth, before.employeeId);
    const fresh = await loadAttendance(tx, auth, id);
    if (fresh.clockOutAt) throw conflict('Already clocked out', 'ALREADY_CLOCKED_OUT');
    assertSpan(fresh.clockInAt, at);
    await tx.attendanceRecord.update({
      where: { id },
      data: {
        clockOutAt: at,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });
    await auditByUser(tx, auth, meta, 'attendance.clock_out', 'attendance', id, {
      employeeId: fresh.employeeId,
      clockOutAt: at.toISOString(),
    });
  });
  return getAttendance(auth, id);
}

/** A complete record for a missed punch. */
export async function createAttendance(
  auth: AuthContext,
  input: z.output<typeof attendanceInputSchema>,
  meta: RequestMeta,
) {
  const employee = await loadEmployee(auth.db, auth, input.employeeId);
  const clockInAt = new Date(input.clockInAt);
  const clockOutAt = new Date(input.clockOutAt);
  assertNotFuture(clockOutAt, 'clockOutAt');
  assertSpan(clockInAt, clockOutAt);
  const record = await auth.db.$transaction(async (tx) => {
    await lockEmployee(tx, auth, employee.id);
    if (await overlappingAttendance(tx, employee.id, clockInAt, clockOutAt)) attendanceOverlap();
    const shiftId = input.shiftId
      ? (await checkShiftForAttendance(tx, employee.id, input.shiftId)).id
      : ((await matchShift(tx, employee.id, clockInAt))?.id ?? null);
    const a = await tx.attendanceRecord.create({
      data: {
        tenantId: auth.tenantId,
        employeeId: employee.id,
        branchId: employee.branchId,
        shiftId,
        clockInAt,
        clockOutAt,
        notes: input.notes ?? null,
        recordedById: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'attendance.created', 'attendance', a.id, {
      employeeId: employee.id,
      clockInAt: clockInAt.toISOString(),
      clockOutAt: clockOutAt.toISOString(),
      shiftId,
    });
    return a;
  });
  return getAttendance(auth, record.id);
}

export async function updateAttendance(
  auth: AuthContext,
  id: string,
  input: z.output<typeof attendanceUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadAttendance(auth.db, auth, id);
  const clockInAt = input.clockInAt ? new Date(input.clockInAt) : before.clockInAt;
  const clockOutAt =
    input.clockOutAt === undefined
      ? before.clockOutAt
      : input.clockOutAt === null
        ? null
        : new Date(input.clockOutAt);
  assertNotFuture(clockInAt, 'clockInAt');
  if (clockOutAt) {
    assertNotFuture(clockOutAt, 'clockOutAt');
    assertSpan(clockInAt, clockOutAt);
  }
  await auth.db.$transaction(async (tx) => {
    await lockEmployee(tx, auth, before.employeeId);
    if (await overlappingAttendance(tx, before.employeeId, clockInAt, clockOutAt, id)) {
      attendanceOverlap();
    }
    await tx.attendanceRecord.update({
      where: { id },
      data: {
        clockInAt,
        clockOutAt,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });
    await auditByUser(tx, auth, meta, 'attendance.updated', 'attendance', id, {
      employeeId: before.employeeId,
      clockInAt: { from: before.clockInAt.toISOString(), to: clockInAt.toISOString() },
      clockOutAt: {
        from: before.clockOutAt?.toISOString() ?? null,
        to: clockOutAt?.toISOString() ?? null,
      },
      ...(input.notes !== undefined ? { notes: { from: before.notes, to: input.notes } } : {}),
    });
  });
  return getAttendance(auth, id);
}

export async function deleteAttendance(auth: AuthContext, id: string, meta: RequestMeta) {
  const a = await loadAttendance(auth.db, auth, id);
  await auth.db.$transaction(async (tx) => {
    await tx.attendanceRecord.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'attendance.deleted', 'attendance', id, {
      employeeId: a.employeeId,
      clockInAt: a.clockInAt.toISOString(),
      clockOutAt: a.clockOutAt?.toISOString() ?? null,
    });
  });
}

export interface AttendanceListQuery {
  from?: string;
  to?: string;
  branchId?: string;
  employeeId?: string;
  openOnly: boolean;
  page: number;
  pageSize: number;
}

export async function listAttendance(auth: AuthContext, q: AttendanceListQuery) {
  const tz = await tenantTimezone(auth);
  const where: Prisma.AttendanceRecordWhereInput = {
    ...branchFilter(auth),
    ...(q.branchId ? { branchId: q.branchId } : {}),
    ...(q.employeeId ? { employeeId: q.employeeId } : {}),
    ...(q.openOnly ? { clockOutAt: null } : {}),
    ...(q.from || q.to
      ? {
          clockInAt: {
            ...(q.from ? { gte: zonedMidnight(q.from, tz) } : {}),
            ...(q.to ? { lt: zonedMidnight(shiftDate(q.to, 1), tz) } : {}),
          },
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.attendanceRecord.findMany({
      where,
      include: attendanceInclude,
      orderBy: [{ clockInAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.attendanceRecord.count({ where }),
  ]);
  const users = await userNames(
    auth,
    rows.map((r) => r.recordedById),
  );
  return paginated(
    rows.map((r) => toAttendanceDto(r, users)),
    total,
    q.page,
    q.pageSize,
  );
}

// ── Summary ────────────────────────────────────────────────────────────────

export interface AttendanceSummaryQuery {
  from: string;
  to: string;
  branchId?: string;
}

export async function attendanceSummary(auth: AuthContext, q: AttendanceSummaryQuery) {
  assertWindow(q.from, q.to, 92);
  const tz = await tenantTimezone(auth);
  const start = zonedMidnight(q.from, tz);
  const end = zonedMidnight(shiftDate(q.to, 1), tz);
  const scope = { ...branchFilter(auth), ...(q.branchId ? { branchId: q.branchId } : {}) };
  const [shifts, records] = await Promise.all([
    auth.db.shift.findMany({
      where: { ...scope, startsAt: { gte: start, lt: end } },
      select: {
        employeeId: true,
        startsAt: true,
        endsAt: true,
        attendance: { select: { clockInAt: true } },
      },
    }),
    auth.db.attendanceRecord.findMany({
      where: { ...scope, clockInAt: { gte: start, lt: end } },
      select: { employeeId: true, clockInAt: true, clockOutAt: true },
    }),
  ]);
  const activeIds = new Set([...shifts, ...records].map((r) => r.employeeId));
  const employees = await auth.db.employee.findMany({
    where: { ...scope, OR: [{ status: 'ACTIVE' }, { id: { in: [...activeIds] } }] },
    select: {
      id: true,
      employeeNumber: true,
      name: true,
      hourlyCost: true,
      branch: branchRef,
    },
    orderBy: [{ name: 'asc' }, { employeeNumber: 'asc' }],
  });

  const now = new Date();
  const showPay = canSeePay(auth);
  interface Acc {
    scheduled: number;
    attended: number;
    absent: number;
    late: number;
    scheduledMs: number;
    workedMs: number;
    open: number;
  }
  const acc = new Map<string, Acc>(
    employees.map((e) => [
      e.id,
      { scheduled: 0, attended: 0, absent: 0, late: 0, scheduledMs: 0, workedMs: 0, open: 0 },
    ]),
  );
  for (const s of shifts) {
    const a = acc.get(s.employeeId);
    if (!a) continue;
    a.scheduled += 1;
    a.scheduledMs += s.endsAt.getTime() - s.startsAt.getTime();
    if (s.attendance) {
      a.attended += 1;
      if (lateMinutes(s.attendance.clockInAt, s.startsAt) > LATE_GRACE_MINUTES) a.late += 1;
    } else if (s.endsAt <= now) {
      a.absent += 1;
    }
  }
  for (const r of records) {
    const a = acc.get(r.employeeId);
    if (!a) continue;
    if (r.clockOutAt) a.workedMs += r.clockOutAt.getTime() - r.clockInAt.getTime();
    else a.open += 1;
  }

  let totalCost = new Prisma.Decimal(0);
  const t: Acc = {
    scheduled: 0,
    attended: 0,
    absent: 0,
    late: 0,
    scheduledMs: 0,
    workedMs: 0,
    open: 0,
  };
  const rows = employees.map((e) => {
    const a = acc.get(e.id)!;
    for (const k of Object.keys(t) as (keyof Acc)[]) t[k] += a[k];
    const worked = new Prisma.Decimal(hours(a.workedMs));
    let cost: string | null = null;
    if (showPay && e.hourlyCost !== null) {
      const c = worked.times(e.hourlyCost).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      totalCost = totalCost.plus(c);
      cost = c.toFixed(2);
    }
    return {
      employee: { id: e.id, employeeNumber: e.employeeNumber, name: e.name },
      branch: e.branch,
      scheduledShifts: a.scheduled,
      attendedShifts: a.attended,
      absentShifts: a.absent,
      lateCount: a.late,
      scheduledHours: hours(a.scheduledMs),
      hoursWorked: worked.toFixed(2),
      openRecords: a.open,
      estimatedLabourCost: cost,
    };
  });
  return {
    from: q.from,
    to: q.to,
    rows,
    totals: {
      scheduledShifts: t.scheduled,
      attendedShifts: t.attended,
      absentShifts: t.absent,
      lateCount: t.late,
      scheduledHours: hours(t.scheduledMs),
      hoursWorked: rows
        .reduce((sum, r) => sum.plus(r.hoursWorked), new Prisma.Decimal(0))
        .toFixed(2),
      openRecords: t.open,
      estimatedLabourCost: showPay ? totalCost.toFixed(2) : null,
    },
  };
}
