import {
  OPEN_STATUSES,
  type contactInputSchema,
  type contactUpdateSchema,
  type contractInputSchema,
  type contractUpdateSchema,
  type customerInputSchema,
  type customerUpdateSchema,
  type locationInputSchema,
  type locationUpdateSchema,
} from '@linenflow/shared';
import type { Contract, Customer, CustomerContact, CustomerLocation, Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { dateOnlyOrNull, formatDateOnly, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { dec, money, moneyOrNull, sum, ZERO } from '../../lib/money.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantDb, TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';

const OPEN_INVOICE = ['ISSUED', 'PARTIALLY_PAID'] as const;

export function toLocationDto(l: CustomerLocation) {
  return {
    id: l.id,
    name: l.name,
    address: l.address,
    city: l.city,
    contactName: l.contactName,
    phone: l.phone,
    deliveryNotes: l.deliveryNotes,
    isDefault: l.isDefault,
    isActive: l.isActive,
  };
}

function toContactDto(c: CustomerContact) {
  return {
    id: c.id,
    name: c.name,
    jobTitle: c.jobTitle,
    email: c.email,
    phone: c.phone,
    isPrimary: c.isPrimary,
    receivesInvoices: c.receivesInvoices,
    smsOptIn: c.smsOptIn,
    whatsappOptIn: c.whatsappOptIn,
    consentRecordedAt: c.consentRecordedAt?.toISOString() ?? null,
    locale: c.locale,
  };
}

/** Message consent changes between `before` and `after` (empty when none). */
function consentChanges(
  before: { smsOptIn: boolean; whatsappOptIn: boolean },
  after: { smsOptIn?: boolean; whatsappOptIn?: boolean },
) {
  const out: Record<string, { from: boolean; to: boolean }> = {};
  for (const key of ['smsOptIn', 'whatsappOptIn'] as const) {
    const to = after[key];
    if (to !== undefined && to !== before[key]) out[key] = { from: before[key], to };
  }
  return out;
}

function summary(c: Customer, openOrders: number, outstanding: Prisma.Decimal) {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    type: c.type,
    city: c.city,
    phone: c.phone,
    email: c.email,
    currency: c.currency,
    isActive: c.isActive,
    openOrders,
    outstanding: money(outstanding),
    createdAt: c.createdAt.toISOString(),
  };
}

/** Outstanding, overdue and unapplied amounts for one customer, in the customer's currency. */
export async function customerBalance(db: TenantDb | TenantTx, customer: Customer) {
  const today = parseDateOnly(formatDateOnly(new Date()));
  const [open, payments, allocations] = await Promise.all([
    db.invoice.findMany({
      where: {
        customerId: customer.id,
        currency: customer.currency,
        status: { in: [...OPEN_INVOICE] },
      },
      select: { total: true, amountPaid: true, amountCredited: true, dueDate: true },
    }),
    db.payment.aggregate({
      where: { customerId: customer.id, currency: customer.currency, status: 'RECORDED' },
      _sum: { amount: true },
    }),
    db.paymentAllocation.aggregate({
      where: {
        payment: { customerId: customer.id, currency: customer.currency, status: 'RECORDED' },
      },
      _sum: { amount: true },
    }),
  ]);
  const owed = (i: (typeof open)[number]) =>
    dec(i.total).minus(i.amountPaid).minus(i.amountCredited);
  const outstanding = sum(open.map(owed));
  const overdue = sum(open.filter((i) => i.dueDate && i.dueDate < today).map(owed));
  const unapplied = dec(payments._sum.amount).minus(dec(allocations._sum.amount));
  return {
    outstanding: money(outstanding),
    overdue: money(overdue),
    unapplied: money(unapplied),
    creditAvailable: customer.creditLimit
      ? money(dec(customer.creditLimit).minus(outstanding))
      : null,
  };
}

async function loadCustomer(auth: AuthContext, id: string) {
  const c = await auth.db.customer.findFirst({ where: { id } });
  if (!c) throw notFound('Customer');
  return c;
}

export interface CustomerListQuery {
  page: number;
  pageSize: number;
  search?: string;
  type?: Customer['type'];
  status?: 'active' | 'inactive';
  sort: 'name' | 'code' | 'createdAt';
  order: 'asc' | 'desc';
}

export async function listCustomers(auth: AuthContext, q: CustomerListQuery) {
  const where: Prisma.CustomerWhereInput = {
    ...(q.type ? { type: q.type } : {}),
    ...(q.status ? { isActive: q.status === 'active' } : {}),
    ...(q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: 'insensitive' } },
            { code: { contains: q.search, mode: 'insensitive' } },
            { email: { contains: q.search, mode: 'insensitive' } },
            { phone: { contains: q.search, mode: 'insensitive' } },
            { city: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.customer.findMany({
      where,
      orderBy: { [q.sort]: q.order },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.customer.count({ where }),
  ]);
  const ids = rows.map((r) => r.id);
  const [orders, invoices] = await Promise.all([
    auth.db.laundryOrder.groupBy({
      by: ['customerId'],
      where: { customerId: { in: ids }, status: { in: [...OPEN_STATUSES] } },
      _count: { _all: true },
    }),
    auth.db.invoice.groupBy({
      by: ['customerId', 'currency'],
      where: { customerId: { in: ids }, status: { in: [...OPEN_INVOICE] } },
      _sum: { total: true, amountPaid: true, amountCredited: true },
    }),
  ]);
  const openBy = new Map(orders.map((o) => [o.customerId, o._count._all]));
  // What is owed in the customer's own currency; other currencies show on the statement.
  const currencyOf = new Map(rows.map((r) => [r.id, r.currency]));
  const owedBy = new Map(
    invoices
      .filter((i) => i.currency === currencyOf.get(i.customerId))
      .map((i) => [
        i.customerId,
        dec(i._sum.total).minus(dec(i._sum.amountPaid)).minus(dec(i._sum.amountCredited)),
      ]),
  );
  return paginated(
    rows.map((c) => summary(c, openBy.get(c.id) ?? 0, owedBy.get(c.id) ?? ZERO)),
    total,
    q.page,
    q.pageSize,
  );
}

export async function getCustomer(auth: AuthContext, id: string) {
  const c = await loadCustomer(auth, id);
  const [locations, contacts, openOrders, balance] = await Promise.all([
    auth.db.customerLocation.findMany({
      where: { customerId: id },
      orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { name: 'asc' }],
    }),
    auth.db.customerContact.findMany({
      where: { customerId: id },
      orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
    }),
    auth.db.laundryOrder.count({ where: { customerId: id, status: { in: [...OPEN_STATUSES] } } }),
    customerBalance(auth.db, c),
  ]);
  return {
    ...summary(c, openOrders, dec(balance.outstanding)),
    tin: c.tin,
    vrn: c.vrn,
    billingAddress: c.billingAddress,
    paymentTermsDays: c.paymentTermsDays,
    creditLimit: moneyOrNull(c.creditLimit),
    notes: c.notes,
    locations: locations.map(toLocationDto),
    contacts: contacts.map(toContactDto),
    balance,
  };
}

function codeTaken(err: unknown): never {
  if (isUniqueViolation(err, 'code')) {
    throw conflict('Another customer already uses this code', 'CUSTOMER_CODE_TAKEN');
  }
  throw err;
}

export async function createCustomer(
  auth: AuthContext,
  input: z.output<typeof customerInputSchema>,
  meta: RequestMeta,
) {
  try {
    const c = await auth.db.$transaction(async (tx) => {
      const created = await tx.customer.create({
        data: {
          tenantId: auth.tenantId,
          code: input.code,
          name: input.name,
          type: input.type,
          email: input.email ?? null,
          phone: input.phone ?? null,
          tin: input.tin ?? null,
          vrn: input.vrn ?? null,
          billingAddress: input.billingAddress ?? null,
          city: input.city ?? null,
          currency: input.currency,
          paymentTermsDays: input.paymentTermsDays,
          creditLimit: input.creditLimit ?? null,
          notes: input.notes ?? null,
          isActive: input.isActive,
        },
      });
      await auditByUser(tx, auth, meta, 'customer.created', 'customer', created.id, {
        code: created.code,
        name: created.name,
      });
      return created;
    });
    return getCustomer(auth, c.id);
  } catch (err) {
    codeTaken(err);
  }
}

const CUSTOMER_FIELDS = [
  'code',
  'name',
  'type',
  'email',
  'phone',
  'tin',
  'vrn',
  'billingAddress',
  'city',
  'currency',
  'paymentTermsDays',
  'creditLimit',
  'notes',
  'isActive',
] as const;

export async function updateCustomer(
  auth: AuthContext,
  id: string,
  input: z.output<typeof customerUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadCustomer(auth, id);
  if (input.currency && input.currency !== before.currency) {
    const used = await auth.db.laundryOrder.count({ where: { customerId: id } });
    if (used > 0) {
      throw conflict(
        'The currency cannot change once the customer has orders',
        'CUSTOMER_CURRENCY_LOCKED',
      );
    }
  }
  try {
    await auth.db.$transaction(async (tx) => {
      await tx.customer.update({ where: { id }, data: input });
      await auditByUser(
        tx,
        auth,
        meta,
        'customer.updated',
        'customer',
        id,
        diff(before, input as Partial<Customer>, CUSTOMER_FIELDS),
      );
    });
  } catch (err) {
    codeTaken(err);
  }
  return getCustomer(auth, id);
}

export async function deleteCustomer(auth: AuthContext, id: string, meta: RequestMeta) {
  const c = await loadCustomer(auth, id);
  const [orders, invoices, payments, contracts] = await Promise.all([
    auth.db.laundryOrder.count({ where: { customerId: id } }),
    auth.db.invoice.count({ where: { customerId: id } }),
    auth.db.payment.count({ where: { customerId: id } }),
    auth.db.contract.count({ where: { customerId: id } }),
  ]);
  if (orders + invoices + payments + contracts > 0) {
    throw conflict(
      'This customer has orders, invoices, payments or contracts. Deactivate the customer instead.',
      'CUSTOMER_IN_USE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.priceList.deleteMany({ where: { customerId: id } });
    await tx.customer.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'customer.deleted', 'customer', id, {
      code: c.code,
      name: c.name,
    });
  });
}

// ── Locations ──────────────────────────────────────────────────────────────

async function clearDefaultLocation(tx: TenantTx, customerId: string, keepId: string) {
  await tx.customerLocation.updateMany({
    where: { customerId, isDefault: true, id: { not: keepId } },
    data: { isDefault: false },
  });
}

export async function createLocation(
  auth: AuthContext,
  customerId: string,
  input: z.output<typeof locationInputSchema>,
  meta: RequestMeta,
) {
  await loadCustomer(auth, customerId);
  const existing = await auth.db.customerLocation.count({ where: { customerId } });
  const l = await auth.db.$transaction(async (tx) => {
    const created = await tx.customerLocation.create({
      data: {
        tenantId: auth.tenantId,
        customerId,
        name: input.name,
        address: input.address,
        city: input.city ?? null,
        contactName: input.contactName ?? null,
        phone: input.phone ?? null,
        deliveryNotes: input.deliveryNotes ?? null,
        // The first location is the default one.
        isDefault: input.isDefault || existing === 0,
        isActive: input.isActive,
      },
    });
    if (created.isDefault) await clearDefaultLocation(tx, customerId, created.id);
    await auditByUser(tx, auth, meta, 'customer.location_added', 'customer', customerId, {
      locationId: created.id,
      name: created.name,
    });
    return created;
  });
  return toLocationDto(l);
}

async function loadLocation(auth: AuthContext, customerId: string, id: string) {
  const l = await auth.db.customerLocation.findFirst({ where: { id, customerId } });
  if (!l) throw notFound('Location');
  return l;
}

export async function updateLocation(
  auth: AuthContext,
  customerId: string,
  id: string,
  input: z.output<typeof locationUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadLocation(auth, customerId, id);
  const l = await auth.db.$transaction(async (tx) => {
    const updated = await tx.customerLocation.update({ where: { id }, data: input });
    if (updated.isDefault) await clearDefaultLocation(tx, customerId, id);
    await auditByUser(tx, auth, meta, 'customer.location_updated', 'customer', customerId, {
      locationId: id,
      ...diff(before, input as Partial<CustomerLocation>, [
        'name',
        'address',
        'city',
        'contactName',
        'phone',
        'deliveryNotes',
        'isDefault',
        'isActive',
      ]),
    });
    return updated;
  });
  return toLocationDto(l);
}

export async function deleteLocation(
  auth: AuthContext,
  customerId: string,
  id: string,
  meta: RequestMeta,
) {
  const l = await loadLocation(auth, customerId, id);
  const used = await auth.db.laundryOrder.count({ where: { locationId: id } });
  if (used > 0) {
    throw conflict('Orders use this location. Deactivate it instead.', 'LOCATION_IN_USE');
  }
  await auth.db.$transaction(async (tx) => {
    await tx.customerLocation.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'customer.location_removed', 'customer', customerId, {
      locationId: id,
      name: l.name,
    });
  });
}

// ── Contacts ───────────────────────────────────────────────────────────────

async function clearPrimaryContact(tx: TenantTx, customerId: string, keepId: string) {
  await tx.customerContact.updateMany({
    where: { customerId, isPrimary: true, id: { not: keepId } },
    data: { isPrimary: false },
  });
}

export async function createContact(
  auth: AuthContext,
  customerId: string,
  input: z.output<typeof contactInputSchema>,
  meta: RequestMeta,
) {
  await loadCustomer(auth, customerId);
  const c = await auth.db.$transaction(async (tx) => {
    const created = await tx.customerContact.create({
      data: {
        tenantId: auth.tenantId,
        customerId,
        name: input.name,
        jobTitle: input.jobTitle ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        isPrimary: input.isPrimary,
        receivesInvoices: input.receivesInvoices,
        smsOptIn: input.smsOptIn,
        whatsappOptIn: input.whatsappOptIn,
        locale: input.locale ?? null,
        consentRecordedAt: input.smsOptIn || input.whatsappOptIn ? new Date() : null,
      },
    });
    if (created.isPrimary) await clearPrimaryContact(tx, customerId, created.id);
    await auditByUser(tx, auth, meta, 'customer.contact_added', 'customer', customerId, {
      contactId: created.id,
      name: created.name,
    });
    const consent = consentChanges({ smsOptIn: false, whatsappOptIn: false }, input);
    if (Object.keys(consent).length) {
      await auditByUser(
        tx,
        auth,
        meta,
        'customer.contact_consent_changed',
        'customer',
        customerId,
        {
          contactId: created.id,
          ...consent,
        },
      );
    }
    return created;
  });
  return toContactDto(c);
}

export async function updateContact(
  auth: AuthContext,
  customerId: string,
  id: string,
  input: z.output<typeof contactUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await auth.db.customerContact.findFirst({ where: { id, customerId } });
  if (!before) throw notFound('Contact');
  const c = await auth.db.$transaction(async (tx) => {
    const consent = consentChanges(before, input);
    const updated = await tx.customerContact.update({
      where: { id },
      data: { ...input, ...(Object.keys(consent).length ? { consentRecordedAt: new Date() } : {}) },
    });
    if (updated.isPrimary) await clearPrimaryContact(tx, customerId, id);
    if (Object.keys(consent).length) {
      await auditByUser(
        tx,
        auth,
        meta,
        'customer.contact_consent_changed',
        'customer',
        customerId,
        {
          contactId: id,
          ...consent,
        },
      );
    }
    await auditByUser(tx, auth, meta, 'customer.contact_updated', 'customer', customerId, {
      contactId: id,
      ...diff(before, input as Partial<CustomerContact>, [
        'name',
        'jobTitle',
        'email',
        'phone',
        'isPrimary',
        'receivesInvoices',
        'locale',
      ]),
    });
    return updated;
  });
  return toContactDto(c);
}

export async function deleteContact(
  auth: AuthContext,
  customerId: string,
  id: string,
  meta: RequestMeta,
) {
  const c = await auth.db.customerContact.findFirst({ where: { id, customerId } });
  if (!c) throw notFound('Contact');
  await auth.db.$transaction(async (tx) => {
    await tx.customerContact.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'customer.contact_removed', 'customer', customerId, {
      contactId: id,
      name: c.name,
    });
  });
}

// ── Contracts ──────────────────────────────────────────────────────────────

const contractInclude = {
  customer: { select: { id: true, code: true, name: true } },
  priceList: { select: { id: true, name: true } },
} satisfies Prisma.ContractInclude;
type ContractRow = Prisma.ContractGetPayload<{ include: typeof contractInclude }>;

/** An ACTIVE contract whose end date has passed is reported as EXPIRED. */
function effectiveStatus(c: Contract): Contract['status'] {
  const today = formatDateOnly(new Date());
  if (c.status === 'ACTIVE' && c.endDate && formatDateOnly(c.endDate) < today) return 'EXPIRED';
  return c.status;
}

export function toContractDto(c: ContractRow) {
  return {
    id: c.id,
    customer: c.customer,
    reference: c.reference,
    title: c.title,
    status: effectiveStatus(c),
    startDate: formatDateOnly(c.startDate),
    endDate: dateOnlyOrNull(c.endDate),
    turnaroundHours: c.turnaroundHours,
    maxLossRatePct: money(c.maxLossRatePct),
    minimumMonthlyValue: moneyOrNull(c.minimumMonthlyValue),
    priceList: c.priceList,
    notes: c.notes,
    approvedAt: c.approvedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
  };
}

export async function listContracts(
  auth: AuthContext,
  q: { customerId?: string; status?: Contract['status'] },
) {
  const rows = await auth.db.contract.findMany({
    where: {
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.status === 'EXPIRED'
        ? {
            OR: [
              { status: 'EXPIRED' },
              { status: 'ACTIVE', endDate: { lt: parseDateOnly(formatDateOnly(new Date())) } },
            ],
          }
        : q.status
          ? { status: q.status }
          : {}),
    },
    include: contractInclude,
    orderBy: [{ startDate: 'desc' }],
    take: 500,
  });
  return {
    data: rows
      .map(toContractDto)
      .filter((c) => !q.status || q.status === 'EXPIRED' || c.status === q.status),
  };
}

async function loadContract(auth: AuthContext, id: string) {
  const c = await auth.db.contract.findFirst({ where: { id }, include: contractInclude });
  if (!c) throw notFound('Contract');
  return c;
}

export async function getContract(auth: AuthContext, id: string) {
  return toContractDto(await loadContract(auth, id));
}

async function assertPriceListFor(auth: AuthContext, customer: Customer, priceListId: string) {
  const p = await auth.db.priceList.findFirst({ where: { id: priceListId } });
  if (!p || (p.customerId && p.customerId !== customer.id)) {
    throw badRequest('Choose a general price list or one of this customer’s price lists');
  }
  if (p.currency !== customer.currency) {
    throw badRequest(`The price list must be in ${customer.currency}`);
  }
}

/**
 * References are unique per workspace regardless of letter case. The unique index compares exact
 * text, so this check catches "ab-1" against "AB-1"; the index still guards concurrent writes.
 */
async function assertReferenceFree(auth: AuthContext, reference: string, exceptId?: string) {
  const other = await auth.db.contract.findFirst({
    where: {
      reference: { equals: reference, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (other)
    throw conflict('Another contract already uses this reference', 'CONTRACT_REFERENCE_TAKEN');
}

function referenceTaken(err: unknown): never {
  if (isUniqueViolation(err, 'reference')) {
    throw conflict('Another contract already uses this reference', 'CONTRACT_REFERENCE_TAKEN');
  }
  throw err;
}

export async function createContract(
  auth: AuthContext,
  customerId: string,
  input: z.output<typeof contractInputSchema>,
  meta: RequestMeta,
) {
  const customer = await loadCustomer(auth, customerId);
  if (input.priceListId) await assertPriceListFor(auth, customer, input.priceListId);
  await assertReferenceFree(auth, input.reference);
  try {
    const c = await auth.db.$transaction(async (tx) => {
      const created = await tx.contract.create({
        data: {
          tenantId: auth.tenantId,
          customerId,
          reference: input.reference,
          title: input.title,
          startDate: parseDateOnly(input.startDate),
          endDate: input.endDate ? parseDateOnly(input.endDate) : null,
          turnaroundHours: input.turnaroundHours,
          maxLossRatePct: input.maxLossRatePct,
          minimumMonthlyValue: input.minimumMonthlyValue ?? null,
          priceListId: input.priceListId ?? null,
          notes: input.notes ?? null,
        },
      });
      await auditByUser(tx, auth, meta, 'contract.created', 'contract', created.id, {
        reference: created.reference,
        customerId,
      });
      return created;
    });
    return getContract(auth, c.id);
  } catch (err) {
    referenceTaken(err);
  }
}

export async function updateContract(
  auth: AuthContext,
  id: string,
  input: z.output<typeof contractUpdateSchema>,
  meta: RequestMeta,
) {
  const before = await loadContract(auth, id);
  if (before.status === 'TERMINATED' || effectiveStatus(before) === 'EXPIRED') {
    throw conflict('Ended contracts cannot be changed', 'CONTRACT_ENDED');
  }
  // Commercial terms of an approved contract change only with approval rights.
  if (before.status === 'ACTIVE' && !auth.permissions.has('contracts.approve')) {
    throw forbidden('Changing an active contract requires approval rights');
  }
  if (input.priceListId) {
    const customer = await loadCustomer(auth, before.customerId);
    await assertPriceListFor(auth, customer, input.priceListId);
  }
  if (input.reference !== undefined) await assertReferenceFree(auth, input.reference, id);
  const data: Prisma.ContractUncheckedUpdateInput = {
    ...input,
    startDate: input.startDate ? parseDateOnly(input.startDate) : undefined,
    endDate:
      input.endDate === undefined ? undefined : input.endDate ? parseDateOnly(input.endDate) : null,
  };
  const start = (data.startDate as Date | undefined) ?? before.startDate;
  const end = data.endDate === undefined ? before.endDate : (data.endDate as Date | null);
  if (end && end < start) throw badRequest('The end date must be on or after the start date');
  try {
    await auth.db.$transaction(async (tx) => {
      await tx.contract.update({ where: { id }, data });
      await auditByUser(
        tx,
        auth,
        meta,
        'contract.updated',
        'contract',
        id,
        diff(before, data as Partial<ContractRow>, [
          'reference',
          'title',
          'startDate',
          'endDate',
          'turnaroundHours',
          'maxLossRatePct',
          'minimumMonthlyValue',
          'priceListId',
          'notes',
        ]),
      );
    });
  } catch (err) {
    referenceTaken(err);
  }
  return getContract(auth, id);
}

export async function setContractStatus(
  auth: AuthContext,
  id: string,
  status: 'ACTIVE' | 'TERMINATED',
  meta: RequestMeta,
) {
  const c = await loadContract(auth, id);
  if (status === 'ACTIVE') {
    if (c.status !== 'DRAFT')
      throw conflict('Only draft contracts can be activated', 'CONTRACT_NOT_DRAFT');
    const overlapping = await auth.db.contract.count({
      where: {
        customerId: c.customerId,
        status: 'ACTIVE',
        id: { not: id },
        startDate: c.endDate ? { lte: c.endDate } : undefined,
        OR: [{ endDate: null }, { endDate: { gte: c.startDate } }],
      },
    });
    if (overlapping > 0) {
      throw conflict(
        'Another active contract covers part of this period. End it first.',
        'CONTRACT_OVERLAP',
      );
    }
  } else if (c.status !== 'ACTIVE') {
    throw conflict('Only active contracts can be terminated', 'CONTRACT_NOT_ACTIVE');
  }
  await auth.db.$transaction(async (tx) => {
    await tx.contract.update({
      where: { id },
      data:
        status === 'ACTIVE'
          ? { status, approvedById: auth.userId, approvedAt: new Date() }
          : {
              status,
              endDate:
                c.endDate && c.endDate < new Date()
                  ? c.endDate
                  : parseDateOnly(formatDateOnly(new Date())),
            },
    });
    await auditByUser(
      tx,
      auth,
      meta,
      status === 'ACTIVE' ? 'contract.activated' : 'contract.terminated',
      'contract',
      id,
      {
        status: { from: c.status, to: status },
      },
    );
  });
  return getContract(auth, id);
}

export async function deleteContract(auth: AuthContext, id: string, meta: RequestMeta) {
  const c = await loadContract(auth, id);
  if (c.status !== 'DRAFT') {
    throw conflict(
      'Only draft contracts can be deleted. Terminate it instead.',
      'CONTRACT_NOT_DRAFT',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.contract.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'contract.deleted', 'contract', id, {
      reference: c.reference,
    });
  });
}
