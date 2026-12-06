import type {
  priceListInputSchema,
  priceListItemsSchema,
  priceListUpdateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { dateOnlyOrNull, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { money } from '../../lib/money.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantDb, TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';

const listInclude = {
  customer: { select: { id: true, code: true, name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.PriceListInclude;
type PriceListRow = Prisma.PriceListGetPayload<{ include: typeof listInclude }>;
type PriceListItemRow = Prisma.PriceListItemGetPayload<object>;

export function toPriceListDto(p: PriceListRow) {
  return {
    id: p.id,
    name: p.name,
    currency: p.currency,
    customer: p.customer,
    isDefault: p.isDefault,
    isActive: p.isActive,
    validFrom: dateOnlyOrNull(p.validFrom),
    validTo: dateOnlyOrNull(p.validTo),
    notes: p.notes,
    itemCount: p._count.items,
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function toPriceListItemDto(i: PriceListItemRow) {
  return {
    id: i.id,
    serviceId: i.serviceId,
    linenCategoryId: i.linenCategoryId,
    unit: i.unit,
    unitPrice: money(i.unitPrice),
    expressSurchargePct: money(i.expressSurchargePct),
  };
}

async function loadList(auth: AuthContext, id: string) {
  const p = await auth.db.priceList.findFirst({ where: { id }, include: listInclude });
  if (!p) throw notFound('Price list');
  return p;
}

export async function listPriceLists(auth: AuthContext, customerId?: string) {
  const rows = await auth.db.priceList.findMany({
    where: customerId ? { customerId } : {},
    include: listInclude,
    orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { name: 'asc' }],
  });
  return { data: rows.map(toPriceListDto) };
}

export async function getPriceList(auth: AuthContext, id: string) {
  const p = await loadList(auth, id);
  const items = await auth.db.priceListItem.findMany({ where: { priceListId: id } });
  return { ...toPriceListDto(p), items: items.map(toPriceListItemDto) };
}

/** Only one default list per currency. */
async function clearOtherDefaults(tx: TenantTx, currency: string, keepId: string) {
  await tx.priceList.updateMany({
    where: { currency, isDefault: true, id: { not: keepId } },
    data: { isDefault: false },
  });
}

export async function createPriceList(
  auth: AuthContext,
  input: z.output<typeof priceListInputSchema>,
  meta: RequestMeta,
) {
  if (input.customerId) {
    const customer = await auth.db.customer.findFirst({ where: { id: input.customerId } });
    if (!customer) throw badRequest('Customer not found');
    if (customer.currency !== input.currency) {
      throw badRequest(`A price list for this customer must be in ${customer.currency}`);
    }
  }
  const created = await auth.db.$transaction(async (tx) => {
    const p = await tx.priceList.create({
      data: {
        tenantId: auth.tenantId,
        name: input.name,
        currency: input.currency,
        customerId: input.customerId ?? null,
        isDefault: input.isDefault,
        isActive: input.isActive,
        validFrom: input.validFrom ? parseDateOnly(input.validFrom) : null,
        validTo: input.validTo ? parseDateOnly(input.validTo) : null,
        notes: input.notes ?? null,
      },
    });
    if (p.isDefault) await clearOtherDefaults(tx, p.currency, p.id);
    await auditByUser(tx, auth, meta, 'price_list.created', 'price_list', p.id, {
      name: p.name,
      currency: p.currency,
      customerId: p.customerId,
    });
    return p;
  });
  return getPriceList(auth, created.id);
}

export async function updatePriceList(
  auth: AuthContext,
  id: string,
  input: z.output<typeof priceListUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadList(auth, id);
  if (input.isDefault && before.customerId) {
    throw badRequest('A customer price list cannot be the default list');
  }
  const data = {
    ...input,
    validFrom:
      input.validFrom === undefined
        ? undefined
        : input.validFrom
          ? parseDateOnly(input.validFrom)
          : null,
    validTo:
      input.validTo === undefined ? undefined : input.validTo ? parseDateOnly(input.validTo) : null,
  };
  const from = data.validFrom === undefined ? before.validFrom : data.validFrom;
  const to = data.validTo === undefined ? before.validTo : data.validTo;
  if (from && to && from > to) throw badRequest('The end date must be on or after the start date');
  await auth.db.$transaction(async (tx) => {
    const p = await tx.priceList.update({ where: { id }, data });
    if (p.isDefault) await clearOtherDefaults(tx, p.currency, p.id);
    await auditByUser(
      tx,
      auth,
      meta,
      'price_list.updated',
      'price_list',
      id,
      diff(before, data as Partial<PriceListRow>, [
        'name',
        'isDefault',
        'isActive',
        'validFrom',
        'validTo',
        'notes',
      ]),
    );
  });
  return getPriceList(auth, id);
}

/** Replaces every price on the list. Prices already copied onto orders are not affected. */
export async function replacePriceListItems(
  auth: AuthContext,
  id: string,
  input: z.output<typeof priceListItemsSchema>,
  meta: RequestMeta,
) {
  await loadList(auth, id);
  const serviceIds = [...new Set(input.items.map((i) => i.serviceId))];
  const categoryIds = [...new Set(input.items.map((i) => i.linenCategoryId))];
  const [services, categories] = await Promise.all([
    auth.db.service.count({ where: { id: { in: serviceIds } } }),
    auth.db.linenCategory.count({ where: { id: { in: categoryIds } } }),
  ]);
  if (services !== serviceIds.length || categories !== categoryIds.length) {
    throw badRequest('Unknown service or linen category');
  }
  const before = await auth.db.priceListItem.count({ where: { priceListId: id } });
  await auth.db.$transaction(async (tx) => {
    await tx.priceListItem.deleteMany({ where: { priceListId: id } });
    if (input.items.length) {
      await tx.priceListItem.createMany({
        data: input.items.map((i) => ({
          tenantId: auth.tenantId,
          priceListId: id,
          serviceId: i.serviceId,
          linenCategoryId: i.linenCategoryId,
          unit: i.unit,
          unitPrice: i.unitPrice,
          expressSurchargePct: i.expressSurchargePct,
        })),
      });
    }
    await tx.priceList.update({ where: { id }, data: { updatedAt: new Date() } });
    await auditByUser(tx, auth, meta, 'price_list.prices_replaced', 'price_list', id, {
      itemCount: { from: before, to: input.items.length },
    });
  });
  return getPriceList(auth, id);
}

export async function deletePriceList(auth: AuthContext, id: string, meta: RequestMeta) {
  const p = await loadList(auth, id);
  const [orders, contracts] = await Promise.all([
    auth.db.laundryOrder.count({ where: { priceListId: id } }),
    auth.db.contract.count({ where: { priceListId: id } }),
  ]);
  if (orders > 0 || contracts > 0) {
    throw conflict(
      'Orders or contracts reference this price list. Deactivate it instead.',
      'PRICE_LIST_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.priceList.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'price_list.deleted', 'price_list', id, { name: p.name });
  });
}

function validOn(at: Date): Prisma.PriceListWhereInput {
  return {
    isActive: true,
    AND: [
      { OR: [{ validFrom: null }, { validFrom: { lte: at } }] },
      { OR: [{ validTo: null }, { validTo: { gte: at } }] },
    ],
  };
}

/**
 * The price list that applies to a customer on a date, in order of precedence:
 *  1. the price list of the customer's active contract,
 *  2. the customer's own active price list,
 *  3. the default price list in the customer's currency.
 */
export async function resolvePriceList(
  db: TenantDb | TenantTx,
  customerId: string,
  at = new Date(),
) {
  const customer = await db.customer.findFirst({ where: { id: customerId } });
  if (!customer) return null;
  const today = parseDateOnly(at.toISOString().slice(0, 10));
  const contract = await db.contract.findFirst({
    where: {
      customerId,
      status: 'ACTIVE',
      priceListId: { not: null },
      startDate: { lte: today },
      OR: [{ endDate: null }, { endDate: { gte: today } }],
      priceList: { ...validOn(today), currency: customer.currency },
    },
    orderBy: { startDate: 'desc' },
    select: { priceListId: true },
  });
  const byContract = contract?.priceListId
    ? await db.priceList.findFirst({ where: { id: contract.priceListId } })
    : null;
  const list =
    byContract ??
    (await db.priceList.findFirst({
      where: { customerId, currency: customer.currency, ...validOn(today) },
      orderBy: { updatedAt: 'desc' },
    })) ??
    (await db.priceList.findFirst({
      where: { customerId: null, isDefault: true, currency: customer.currency, ...validOn(today) },
    }));
  return list ? { list, customer } : { list: null, customer };
}

export async function quoteForCustomer(auth: AuthContext, customerId: string) {
  const resolved = await resolvePriceList(auth.db, customerId);
  if (!resolved) throw notFound('Customer');
  if (!resolved.list) return { priceList: null, items: [] };
  const items = await auth.db.priceListItem.findMany({ where: { priceListId: resolved.list.id } });
  return {
    priceList: {
      id: resolved.list.id,
      name: resolved.list.name,
      currency: resolved.list.currency,
    },
    items: items.map(toPriceListItemDto),
  };
}
