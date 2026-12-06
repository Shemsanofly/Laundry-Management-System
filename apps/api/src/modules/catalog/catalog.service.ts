import type {
  linenCategoryInputSchema,
  linenCategoryUpdateSchema,
  serviceInputSchema,
  serviceUpdateSchema,
} from '@linenflow/shared';
import type { LinenCategory, Service } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { conflict, notFound } from '../../lib/errors.js';
import { weightOrNull } from '../../lib/money.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';

export function toServiceDto(s: Service) {
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    description: s.description,
    isActive: s.isActive,
    sortOrder: s.sortOrder,
  };
}

export function toLinenCategoryDto(c: LinenCategory) {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    defaultUnit: c.defaultUnit,
    standardWeightKg: weightOrNull(c.standardWeightKg),
    isActive: c.isActive,
    sortOrder: c.sortOrder,
  };
}

function codeTaken(err: unknown, what: string): never {
  if (isUniqueViolation(err, 'code'))
    throw conflict(`Another ${what} already uses this code`, 'CODE_TAKEN');
  throw err;
}

// ── Services ───────────────────────────────────────────────────────────────

export async function listServices(auth: AuthContext, includeInactive: boolean) {
  const rows = await auth.db.service.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  return { data: rows.map(toServiceDto) };
}

export async function createService(
  auth: AuthContext,
  input: z.output<typeof serviceInputSchema>,
  meta: RequestMeta,
) {
  try {
    const s = await auth.db.$transaction(async (tx) => {
      const created = await tx.service.create({
        data: { tenantId: auth.tenantId, ...input, description: input.description ?? null },
      });
      await auditByUser(tx, auth, meta, 'service.created', 'service', created.id, {
        code: created.code,
        name: created.name,
      });
      return created;
    });
    return toServiceDto(s);
  } catch (err) {
    codeTaken(err, 'service');
  }
}

export async function updateService(
  auth: AuthContext,
  id: string,
  input: z.output<typeof serviceUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await auth.db.service.findFirst({ where: { id } });
  if (!before) throw notFound('Service');
  try {
    const s = await auth.db.$transaction(async (tx) => {
      const updated = await tx.service.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'service.updated',
        'service',
        id,
        diff(before, input as Partial<Service>, [
          'code',
          'name',
          'description',
          'isActive',
          'sortOrder',
        ]),
      );
      return updated;
    });
    return toServiceDto(s);
  } catch (err) {
    codeTaken(err, 'service');
  }
}

export async function deleteService(auth: AuthContext, id: string, meta: RequestMeta) {
  const s = await auth.db.service.findFirst({
    where: { id },
    include: { _count: { select: { orderItems: true, priceListItems: true } } },
  });
  if (!s) throw notFound('Service');
  if (s._count.orderItems > 0 || s._count.priceListItems > 0) {
    throw conflict(
      'This service is used by orders or price lists. Deactivate it instead.',
      'SERVICE_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.service.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'service.deleted', 'service', id, {
      code: s.code,
      name: s.name,
    });
  });
}

// ── Linen categories ───────────────────────────────────────────────────────

export async function listLinenCategories(auth: AuthContext, includeInactive: boolean) {
  const rows = await auth.db.linenCategory.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  return { data: rows.map(toLinenCategoryDto) };
}

export async function createLinenCategory(
  auth: AuthContext,
  input: z.output<typeof linenCategoryInputSchema>,
  meta: RequestMeta,
) {
  try {
    const c = await auth.db.$transaction(async (tx) => {
      const created = await tx.linenCategory.create({
        data: {
          tenantId: auth.tenantId,
          ...input,
          standardWeightKg: input.standardWeightKg ?? null,
        },
      });
      await auditByUser(tx, auth, meta, 'linen_category.created', 'linen_category', created.id, {
        code: created.code,
        name: created.name,
      });
      return created;
    });
    return toLinenCategoryDto(c);
  } catch (err) {
    codeTaken(err, 'linen category');
  }
}

export async function updateLinenCategory(
  auth: AuthContext,
  id: string,
  input: z.output<typeof linenCategoryUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await auth.db.linenCategory.findFirst({ where: { id } });
  if (!before) throw notFound('Linen category');
  try {
    const c = await auth.db.$transaction(async (tx) => {
      const updated = await tx.linenCategory.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'linen_category.updated',
        'linen_category',
        id,
        diff(before, input as Partial<LinenCategory>, [
          'code',
          'name',
          'defaultUnit',
          'standardWeightKg',
          'isActive',
          'sortOrder',
        ]),
      );
      return updated;
    });
    return toLinenCategoryDto(c);
  } catch (err) {
    codeTaken(err, 'linen category');
  }
}

export async function deleteLinenCategory(auth: AuthContext, id: string, meta: RequestMeta) {
  const c = await auth.db.linenCategory.findFirst({
    where: { id },
    include: { _count: { select: { orderItems: true, priceListItems: true } } },
  });
  if (!c) throw notFound('Linen category');
  if (c._count.orderItems > 0 || c._count.priceListItems > 0) {
    throw conflict(
      'This linen category is used by orders or price lists. Deactivate it instead.',
      'LINEN_CATEGORY_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.linenCategory.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'linen_category.deleted', 'linen_category', id, {
      code: c.code,
      name: c.name,
    });
  });
}
