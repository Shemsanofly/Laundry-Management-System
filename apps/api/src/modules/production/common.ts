/** Helpers shared by the production, maintenance and quality services. */
import type { Prisma } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';

export const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';

export async function tenantTimezone(db: AuthContext['db'] | TenantTx): Promise<string> {
  const s = await db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  return s?.timezone ?? DEFAULT_TIMEZONE;
}

/** Display names of the given users, for "recorded by" fields. */
export async function userNames(
  db: AuthContext['db'],
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const users = await db.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name]));
}

export function userRef(names: Map<string, string>, id: string | null | undefined) {
  return id ? { id, name: names.get(id) ?? 'Former user' } : null;
}

export function versionConflict(entity: string): never {
  throw new AppError(
    409,
    'VERSION_CONFLICT',
    `Someone else changed this ${entity}. Reload it and try again.`,
  );
}

/** Tells open production boards to refresh. */
export function publishProduction(auth: AuthContext, payload: Record<string, unknown>) {
  realtime.toTenant(auth.tenantId, 'batch:changed', payload);
}

export function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
}

export function decimalString(
  v: Prisma.Decimal | null | undefined,
  places: number,
): string | null {
  return v === null || v === undefined ? null : v.toFixed(places);
}
