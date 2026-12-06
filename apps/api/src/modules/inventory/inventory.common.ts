/** Helpers shared by the inventory, purchasing, expense and utility services. */
import { Prisma } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { localDate } from '../../lib/dates.js';
import { dec } from '../../lib/money.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';

export const qty = (v: Prisma.Decimal.Value | null | undefined) => dec(v).toFixed(3);
export const qtyOrNull = (v: Prisma.Decimal.Value | null | undefined) =>
  v === null || v === undefined ? null : dec(v).toFixed(3);
export const cost = (v: Prisma.Decimal.Value | null | undefined) => dec(v).toFixed(4);
export const amount = (v: Prisma.Decimal.Value | null | undefined) =>
  dec(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

export const branchRef = { select: { id: true, code: true, name: true } } as const;
export const itemSelect = {
  select: { id: true, sku: true, name: true, unit: true, category: true },
} as const;

/** Today's date (`yyyy-MM-dd`) in the workspace time zone. */
export async function tenantToday(auth: AuthContext, db: AuthContext['db'] | TenantTx = auth.db) {
  const settings = await db.tenantSettings.findFirst({ where: {} });
  return localDate(new Date(), settings?.timezone ?? 'Africa/Dar_es_Salaam');
}

/** Names of users referenced by id columns that have no relation (createdById …). */
export async function userNames(
  db: AuthContext['db'],
  ids: (string | null | undefined)[],
): Promise<Map<string, { id: string; name: string }>> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!unique.length) return new Map();
  const users = await db.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u]));
}

export function personOf(
  names: Map<string, { id: string; name: string }>,
  id: string | null | undefined,
) {
  return id ? (names.get(id) ?? null) : null;
}

export function staleVersion(entity: string): never {
  throw new AppError(
    409,
    'VERSION_CONFLICT',
    `Someone else changed this ${entity}. Reload it and try again.`,
  );
}
