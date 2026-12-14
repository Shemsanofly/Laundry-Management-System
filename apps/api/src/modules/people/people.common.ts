/** Helpers shared by the people services (employees, shifts, attendance). */
import { DEFAULT_TIMEZONE } from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import { branchFilter } from '../../lib/branch-access.js';
import { badRequest, notFound } from '../../lib/errors.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';

export type Db = AuthContext['db'] | TenantTx;

/** Pay data (hourly cost) is visible only to people who can manage employees. */
export function canSeePay(auth: AuthContext): boolean {
  return auth.permissions.has('employees.edit');
}

export async function tenantTimezone(auth: AuthContext): Promise<string> {
  const s = await auth.db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  return s?.timezone ?? DEFAULT_TIMEZONE;
}

/** Loads an employee the caller may see (other branches read as not found). */
export async function loadEmployee(db: Db, auth: AuthContext, id: string) {
  const e = await db.employee.findFirst({ where: { id, ...branchFilter(auth) } });
  if (!e) throw notFound('Employee');
  return e;
}

/** Locks the employee row for the rest of the transaction (serialises shift/attendance writes). */
export async function lockEmployee(tx: TenantTx, auth: AuthContext, id: string) {
  await tx.$queryRaw`SELECT id FROM "Employee" WHERE "tenantId" = ${auth.tenantId} AND id = ${id} FOR UPDATE`;
}

export function requireActive(e: { status: string; name: string }) {
  if (e.status !== 'ACTIVE') {
    throw badRequest(`${e.name} is inactive`, [
      { path: 'employeeId', message: 'This employee is inactive' },
    ]);
  }
}

const MS_PER_HOUR = 3_600_000;

/** Milliseconds as hours with 2 decimal places. */
export function hours(ms: number): string {
  return new Prisma.Decimal(ms).dividedBy(MS_PER_HOUR).toFixed(2);
}

export function minutesBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 60_000);
}

/** `yyyy-MM-dd` plus a number of days (calendar arithmetic, timezone-free). */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()) /
      86_400_000,
  );
}

export function assertWindow(from: string, to: string, maxDays: number) {
  const span = daysBetween(from, to);
  if (span < 0)
    throw badRequest('The end date must be on or after the start date', [
      { path: 'to', message: 'Must be on or after the start date' },
    ]);
  if (span + 1 > maxDays) {
    throw badRequest(`Choose a period of at most ${maxDays} days`, [
      { path: 'to', message: `At most ${maxDays} days` },
    ]);
  }
}

export const branchRef = { select: { id: true, code: true, name: true } } as const;
export const employeeRef = { select: { id: true, employeeNumber: true, name: true } } as const;
