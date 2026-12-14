/** Departments and employee profiles. */
import type {
  departmentInputSchema,
  departmentUpdateSchema,
  EmployeeStatus,
  employeeInputSchema,
  employeeUpdateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { branchFilter, requireBranch } from '../../lib/branch-access.js';
import { dateOnlyOrNull, parseDateOnly } from '../../lib/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { branchRef, canSeePay, loadEmployee, type Db } from './people.common.js';

// ── Departments ────────────────────────────────────────────────────────────

const departmentInclude = { _count: { select: { employees: true } } } as const;
type DepartmentRow = Prisma.DepartmentGetPayload<{ include: typeof departmentInclude }>;

function toDepartmentDto(d: DepartmentRow) {
  return {
    id: d.id,
    code: d.code,
    name: d.name,
    description: d.description,
    isActive: d.isActive,
    employeeCount: d._count.employees,
    createdAt: d.createdAt.toISOString(),
  };
}

function departmentCodeTaken(err: unknown): never {
  if (isUniqueViolation(err)) {
    throw new AppError(409, 'CODE_TAKEN', 'Another department already uses this code', [
      { path: 'code', message: 'Already in use' },
    ]);
  }
  throw err;
}

async function loadDepartment(auth: AuthContext, id: string) {
  const d = await auth.db.department.findFirst({ where: { id }, include: departmentInclude });
  if (!d) throw notFound('Department');
  return d;
}

export async function listDepartments(auth: AuthContext, includeInactive: boolean) {
  const rows = await auth.db.department.findMany({
    where: includeInactive ? {} : { isActive: true },
    include: departmentInclude,
    orderBy: { name: 'asc' },
  });
  return { data: rows.map(toDepartmentDto) };
}

export async function getDepartment(auth: AuthContext, id: string) {
  return toDepartmentDto(await loadDepartment(auth, id));
}

export async function createDepartment(
  auth: AuthContext,
  input: z.output<typeof departmentInputSchema>,
  meta: RequestMeta,
) {
  try {
    const d = await auth.db.$transaction(async (tx) => {
      const created = await tx.department.create({
        data: {
          tenantId: auth.tenantId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          isActive: input.isActive,
        },
      });
      await auditByUser(tx, auth, meta, 'department.created', 'department', created.id, {
        code: created.code,
        name: created.name,
      });
      return created;
    });
    return getDepartment(auth, d.id);
  } catch (err) {
    departmentCodeTaken(err);
  }
}

export async function updateDepartment(
  auth: AuthContext,
  id: string,
  input: z.output<typeof departmentUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadDepartment(auth, id);
  try {
    await auth.db.$transaction(async (tx) => {
      await tx.department.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'department.updated',
        'department',
        id,
        diff(before, input, ['code', 'name', 'description', 'isActive']),
      );
    });
  } catch (err) {
    departmentCodeTaken(err);
  }
  return getDepartment(auth, id);
}

export async function deleteDepartment(auth: AuthContext, id: string, meta: RequestMeta) {
  const d = await loadDepartment(auth, id);
  if (d._count.employees > 0) {
    throw conflict(
      'This department has employees. Move them to another department or deactivate it instead.',
      'DEPARTMENT_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.department.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'department.deleted', 'department', id, {
      code: d.code,
      name: d.name,
    });
  });
}

// ── Employees ──────────────────────────────────────────────────────────────

const employeeInclude = {
  branch: branchRef,
  department: { select: { id: true, code: true, name: true } },
  user: { select: { id: true, name: true, email: true } },
  attendance: {
    where: { clockOutAt: null },
    select: { id: true, clockInAt: true },
    orderBy: { clockInAt: 'desc' },
    take: 1,
  },
} satisfies Prisma.EmployeeInclude;
type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>;

function toEmployeeDto(e: EmployeeRow, showPay: boolean) {
  const open = e.attendance[0] ?? null;
  return {
    id: e.id,
    employeeNumber: e.employeeNumber,
    name: e.name,
    phone: e.phone,
    email: e.email,
    jobTitle: e.jobTitle,
    status: e.status as EmployeeStatus,
    hireDate: dateOnlyOrNull(e.hireDate),
    branch: e.branch,
    department: e.department,
    user: e.user,
    hourlyCost: showPay && e.hourlyCost !== null ? e.hourlyCost.toFixed(2) : null,
    notes: e.notes,
    clockedInAt: open ? open.clockInAt.toISOString() : null,
    openAttendanceId: open?.id ?? null,
    version: e.version,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

function versionConflict(): never {
  throw new AppError(
    409,
    'VERSION_CONFLICT',
    'Someone else changed this employee. Reload it and try again.',
  );
}

function employeeUniqueViolation(err: unknown): never {
  if (isUniqueViolation(err, 'userId')) {
    throw new AppError(409, 'USER_ALREADY_LINKED', 'This login is linked to another employee', [
      { path: 'userId', message: 'Already linked to another employee' },
    ]);
  }
  if (isUniqueViolation(err)) {
    throw new AppError(409, 'EMPLOYEE_NUMBER_TAKEN', 'Another employee has this number', [
      { path: 'employeeNumber', message: 'Already in use' },
    ]);
  }
  throw err;
}

async function checkDepartment(db: Db, departmentId: string | null | undefined) {
  if (!departmentId) return;
  const d = await db.department.findFirst({ where: { id: departmentId } });
  if (!d)
    throw badRequest('Department not found', [{ path: 'departmentId', message: 'Not found' }]);
}

async function checkUser(db: Db, userId: string | null | undefined, employeeId?: string) {
  if (!userId) return;
  const u = await db.user.findFirst({
    where: { id: userId, deletedAt: null, role: { audience: 'STAFF' } },
    select: { id: true, employee: { select: { id: true } } },
  });
  if (!u) throw badRequest('User not found', [{ path: 'userId', message: 'Not found' }]);
  if (u.employee && u.employee.id !== employeeId) {
    throw new AppError(409, 'USER_ALREADY_LINKED', 'This login is linked to another employee', [
      { path: 'userId', message: 'Already linked to another employee' },
    ]);
  }
}

/** Audit view of an employee change: pay values are never written to the audit log. */
function redactPay(changes: Record<string, unknown>) {
  if ('hourlyCost' in changes) changes.hourlyCost = '[REDACTED]';
  return changes;
}

export interface EmployeeListQuery {
  search?: string;
  branchId?: string;
  departmentId?: string;
  status?: EmployeeStatus;
  page: number;
  pageSize: number;
}

export async function listEmployees(auth: AuthContext, q: EmployeeListQuery) {
  const where: Prisma.EmployeeWhereInput = {
    AND: [
      branchFilter(auth),
      q.branchId ? { branchId: q.branchId } : {},
      q.departmentId ? { departmentId: q.departmentId } : {},
      q.status ? { status: q.status } : {},
      q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { employeeNumber: { contains: q.search, mode: 'insensitive' } },
              { jobTitle: { contains: q.search, mode: 'insensitive' } },
              { phone: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    auth.db.employee.findMany({
      where,
      include: employeeInclude,
      orderBy: [{ name: 'asc' }, { employeeNumber: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.employee.count({ where }),
  ]);
  const showPay = canSeePay(auth);
  return paginated(
    rows.map((e) => toEmployeeDto(e, showPay)),
    total,
    q.page,
    q.pageSize,
  );
}

export async function getEmployee(auth: AuthContext, id: string) {
  const e = await auth.db.employee.findFirst({
    where: { id, ...branchFilter(auth) },
    include: employeeInclude,
  });
  if (!e) throw notFound('Employee');
  return toEmployeeDto(e, canSeePay(auth));
}

/** The employee record linked to the signed-in user's login. */
export async function getMyEmployee(auth: AuthContext) {
  const e = await auth.db.employee.findFirst({
    where: { userId: auth.userId },
    include: employeeInclude,
  });
  if (!e) throw notFound('Employee');
  return toEmployeeDto(e, canSeePay(auth));
}

export async function createEmployee(
  auth: AuthContext,
  input: z.output<typeof employeeInputSchema>,
  meta: RequestMeta,
) {
  await requireBranch(auth, input.branchId);
  await checkDepartment(auth.db, input.departmentId);
  await checkUser(auth.db, input.userId);
  try {
    const created = await auth.db.$transaction(async (tx) => {
      const employeeNumber =
        input.employeeNumber ?? (await nextDocumentNumber(tx, auth.tenantId, 'employee', 'EMP'));
      const e = await tx.employee.create({
        data: {
          tenantId: auth.tenantId,
          employeeNumber,
          name: input.name,
          phone: input.phone ?? null,
          email: input.email ?? null,
          jobTitle: input.jobTitle ?? null,
          departmentId: input.departmentId ?? null,
          branchId: input.branchId,
          userId: input.userId ?? null,
          hireDate: input.hireDate ? parseDateOnly(input.hireDate) : null,
          status: input.status,
          hourlyCost: input.hourlyCost ?? null,
          notes: input.notes ?? null,
        },
      });
      await auditByUser(tx, auth, meta, 'employee.created', 'employee', e.id, {
        employeeNumber: e.employeeNumber,
        name: e.name,
        branchId: e.branchId,
        userId: e.userId,
        ...(e.hourlyCost !== null ? { hourlyCost: '[REDACTED]' } : {}),
      });
      return e;
    });
    return getEmployee(auth, created.id);
  } catch (err) {
    employeeUniqueViolation(err);
  }
}

const EMPLOYEE_FIELDS = [
  'employeeNumber',
  'name',
  'phone',
  'email',
  'jobTitle',
  'departmentId',
  'branchId',
  'userId',
  'hireDate',
  'status',
  'hourlyCost',
  'notes',
] as const;

export async function updateEmployee(
  auth: AuthContext,
  id: string,
  input: z.output<typeof employeeUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadEmployee(auth.db, auth, id);
  if (before.version !== input.version) versionConflict();
  if (input.branchId && input.branchId !== before.branchId) {
    await requireBranch(auth, input.branchId);
  }
  if (input.departmentId !== undefined) await checkDepartment(auth.db, input.departmentId);
  if (input.userId !== undefined) await checkUser(auth.db, input.userId, id);

  const { version, hireDate, ...rest } = input;
  const data: Prisma.EmployeeUncheckedUpdateManyInput = {
    ...rest,
    ...(hireDate !== undefined ? { hireDate: hireDate ? parseDateOnly(hireDate) : null } : {}),
    version: { increment: 1 },
  };
  try {
    await auth.db.$transaction(async (tx) => {
      const updated = await tx.employee.updateMany({ where: { id, version }, data });
      if (updated.count === 0) versionConflict();
      const after = {
        ...rest,
        ...(hireDate !== undefined ? { hireDate: hireDate ? parseDateOnly(hireDate) : null } : {}),
      };
      await auditByUser(
        tx,
        auth,
        meta,
        'employee.updated',
        'employee',
        id,
        redactPay(diff(before, after as Partial<typeof before>, EMPLOYEE_FIELDS)),
      );
    });
  } catch (err) {
    employeeUniqueViolation(err);
  }
  return getEmployee(auth, id);
}

export async function deleteEmployee(auth: AuthContext, id: string, meta: RequestMeta) {
  const e = await loadEmployee(auth.db, auth, id);
  const [shifts, attendance, batches] = await Promise.all([
    auth.db.shift.count({ where: { employeeId: id } }),
    auth.db.attendanceRecord.count({ where: { employeeId: id } }),
    auth.db.productionBatch.count({ where: { operatorId: id } }),
  ]);
  if (shifts + attendance + batches > 0) {
    throw conflict(
      'This employee has shifts, attendance or production records. Set them to inactive instead.',
      'EMPLOYEE_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.employee.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'employee.deleted', 'employee', id, {
      employeeNumber: e.employeeNumber,
      name: e.name,
    });
  });
}
