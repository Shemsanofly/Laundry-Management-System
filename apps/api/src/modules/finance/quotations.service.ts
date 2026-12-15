import type { QuotationStatus, quotationInputSchema } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../../lib/dates.js';
import { AppError, badRequest, conflict, notFound, validationError } from '../../lib/errors.js';
import { dec, money, round2, sum, ZERO } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantDb, TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { portalChanged, portalUsersOf } from '../portal/portal-events.js';

/**
 * Quotations: priced offers to a customer. A draft can be edited or deleted. Sending numbers it
 * (`QUO-YYYY-000001`, gapless) and freezes it; afterwards only the customer's answer, a
 * cancellation or the conversion to a price list is recorded, each beside the original figures.
 * A sent quotation past its validity date reads as expired and can no longer be accepted.
 */

export const QUOTATION_PREFIX = 'QUO';
/** Validity of a new or copied quotation, in days from today. */
const COPY_VALID_DAYS = 30;

type QuotationInput = z.output<typeof quotationInputSchema>;

const quotationInclude = {
  customer: { select: { id: true, code: true, name: true, currency: true } },
  priceList: { select: { id: true, name: true } },
} satisfies Prisma.QuotationInclude;
type QuotationRow = Prisma.QuotationGetPayload<{ include: typeof quotationInclude }>;

async function workspaceToday(db: TenantDb | TenantTx): Promise<string> {
  const s = await db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  return localDate(new Date(), s?.timezone ?? 'Africa/Dar_es_Salaam');
}

function isExpired(q: { status: QuotationStatus; validUntil: Date }, today: string) {
  return q.status === 'SENT' && formatDateOnly(q.validUntil) < today;
}

function toSummary(q: QuotationRow, today: string) {
  return {
    id: q.id,
    quotationNumber: q.quotationNumber,
    status: q.status,
    expired: isExpired(q, today),
    customer: { id: q.customer.id, code: q.customer.code, name: q.customer.name },
    title: q.title,
    currency: q.currency,
    issueDate: q.issueDate ? formatDateOnly(q.issueDate) : null,
    validUntil: formatDateOnly(q.validUntil),
    subtotal: money(q.subtotal),
    vatRatePct: money(q.vatRatePct),
    taxTotal: money(q.taxTotal),
    total: money(q.total),
    priceList: q.priceList,
    createdAt: q.createdAt.toISOString(),
  };
}

export interface QuotationListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: QuotationStatus | 'EXPIRED';
  customerId?: string;
  from?: string;
  to?: string;
}

function listWhere(q: Omit<QuotationListQuery, 'page' | 'pageSize'>, today: string) {
  const todayDate = parseDateOnly(today);
  const status: Prisma.QuotationWhereInput =
    q.status === 'EXPIRED'
      ? { status: 'SENT', validUntil: { lt: todayDate } }
      : q.status === 'SENT'
        ? { status: 'SENT', validUntil: { gte: todayDate } }
        : q.status
          ? { status: q.status }
          : {};
  return {
    ...status,
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.from || q.to
      ? {
          createdAt: {
            ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
            ...(q.to ? { lt: addDays(parseDateOnly(q.to), 1) } : {}),
          },
        }
      : {}),
    ...(q.search
      ? {
          OR: [
            { quotationNumber: { contains: q.search, mode: 'insensitive' } },
            { title: { contains: q.search, mode: 'insensitive' } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
            { customer: { code: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  } satisfies Prisma.QuotationWhereInput;
}

export async function listQuotations(auth: AuthContext, q: QuotationListQuery) {
  const today = await workspaceToday(auth.db);
  const where = listWhere(q, today);
  const [rows, total] = await Promise.all([
    auth.db.quotation.findMany({
      where,
      include: quotationInclude,
      orderBy: [{ createdAt: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.quotation.count({ where }),
  ]);
  return paginated(
    rows.map((r) => toSummary(r, today)),
    total,
    q.page,
    q.pageSize,
  );
}

async function userNames(db: TenantDb, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (!wanted.length) return new Map<string, string>();
  const users = await db.user.findMany({
    where: { id: { in: wanted } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name]));
}

export async function getQuotation(auth: AuthContext, id: string) {
  const q = await auth.db.quotation.findFirst({
    where: { id },
    include: {
      ...quotationInclude,
      copiedFrom: { select: { id: true, quotationNumber: true } },
      lines: {
        orderBy: { sortOrder: 'asc' },
        include: {
          service: { select: { id: true, name: true } },
          linenCategory: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!q) throw notFound('Quotation');
  const [today, names] = await Promise.all([
    workspaceToday(auth.db),
    userNames(auth.db, [q.createdById, q.sentById, q.respondedById]),
  ]);
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  return {
    ...toSummary(q, today),
    notes: q.notes,
    lines: q.lines.map((l) => ({
      id: l.id,
      service: l.service,
      linenCategory: l.linenCategory,
      description: l.description,
      quantity: dec(l.quantity).toFixed(3),
      unit: l.unit,
      unitPrice: money(l.unitPrice),
      amount: money(l.amount),
    })),
    createdBy: name(q.createdById),
    sentAt: q.sentAt?.toISOString() ?? null,
    sentBy: name(q.sentById),
    respondedAt: q.respondedAt?.toISOString() ?? null,
    responseChannel: q.responseChannel,
    respondedBy: name(q.respondedById),
    responseNote: q.responseNote,
    cancelledAt: q.cancelledAt?.toISOString() ?? null,
    cancelReason: q.cancelReason,
    convertedAt: q.convertedAt?.toISOString() ?? null,
    copiedFrom: q.copiedFrom,
    priceableLines: q.lines.filter((l) => l.serviceId && l.linenCategoryId).length,
    customerCurrency: q.customer.currency,
  };
}

// ── Drafts ─────────────────────────────────────────────────────────────────

/** Customer, currency, VAT rate and priced lines of a draft, checked against the workspace. */
async function prepareDraft(auth: AuthContext, input: QuotationInput) {
  const [customer, settings, today] = await Promise.all([
    auth.db.customer.findFirst({ where: { id: input.customerId } }),
    auth.db.tenantSettings.findFirst({ where: {} }),
    workspaceToday(auth.db),
  ]);
  if (!customer) {
    throw validationError([{ path: 'customerId', message: 'Select a customer' }]);
  }
  if (!customer.isActive) {
    throw validationError([{ path: 'customerId', message: 'This customer is inactive' }]);
  }
  if (input.validUntil < today) {
    throw validationError([{ path: 'validUntil', message: 'Choose today or a later date' }]);
  }
  const serviceIds = [...new Set(input.lines.map((l) => l.serviceId).filter((v) => !!v))];
  const categoryIds = [...new Set(input.lines.map((l) => l.linenCategoryId).filter((v) => !!v))];
  const [services, categories] = await Promise.all([
    serviceIds.length
      ? auth.db.service.findMany({
          where: { id: { in: serviceIds as string[] } },
          select: { id: true },
        })
      : [],
    categoryIds.length
      ? auth.db.linenCategory.findMany({
          where: { id: { in: categoryIds as string[] } },
          select: { id: true },
        })
      : [],
  ]);
  const knownServices = new Set(services.map((s) => s.id));
  const knownCategories = new Set(categories.map((c) => c.id));
  const problems: { path: string; message: string }[] = [];
  input.lines.forEach((l, i) => {
    if (l.serviceId && !knownServices.has(l.serviceId)) {
      problems.push({ path: `lines.${i}.serviceId`, message: 'Select a service' });
    }
    if (l.linenCategoryId && !knownCategories.has(l.linenCategoryId)) {
      problems.push({ path: `lines.${i}.linenCategoryId`, message: 'Select a linen type' });
    }
  });
  if (problems.length) throw validationError(problems);

  const lines = input.lines.map((l, i) => {
    const quantity = dec(l.quantity);
    return {
      serviceId: l.serviceId ?? null,
      linenCategoryId: l.linenCategoryId ?? null,
      description: l.description,
      quantity,
      unit: l.unit,
      unitPrice: dec(l.unitPrice),
      amount: round2(quantity.times(l.unitPrice)),
      sortOrder: i,
    };
  });
  const subtotal = sum(lines.map((l) => l.amount));
  const vatRate = settings?.vatEnabled ? dec(settings.vatRatePercent) : ZERO;
  const taxTotal = round2(subtotal.times(vatRate).div(100));
  return {
    customer,
    lines,
    header: {
      customerId: customer.id,
      title: input.title,
      currency: input.currency ?? customer.currency,
      validUntil: parseDateOnly(input.validUntil),
      notes: input.notes ?? null,
      subtotal,
      vatRatePct: vatRate,
      taxTotal,
      total: subtotal.plus(taxTotal),
    },
  };
}

/** Today in the workspace, the default validity and the VAT rate a draft would be priced at. */
export async function quotationDefaults(auth: AuthContext) {
  const settings = await auth.db.tenantSettings.findFirst({
    where: {},
    select: { timezone: true, vatEnabled: true, vatRatePercent: true },
  });
  const today = localDate(new Date(), settings?.timezone ?? 'Africa/Dar_es_Salaam');
  return {
    today,
    validUntil: formatDateOnly(addDays(parseDateOnly(today), COPY_VALID_DAYS)),
    vatRatePct: settings?.vatEnabled ? dec(settings.vatRatePercent).toFixed(2) : '0.00',
  };
}

export async function createQuotation(auth: AuthContext, input: QuotationInput, meta: RequestMeta) {
  const draft = await prepareDraft(auth, input);
  const created = await auth.db.$transaction(async (tx) => {
    const q = await tx.quotation.create({
      data: { tenantId: auth.tenantId, ...draft.header, createdById: auth.userId },
    });
    await tx.quotationLine.createMany({
      data: draft.lines.map((l) => ({ ...l, tenantId: auth.tenantId, quotationId: q.id })),
    });
    await auditByUser(tx, auth, meta, 'quotation.created', 'quotation', q.id, {
      customer: draft.customer.code,
      title: q.title,
      total: money(q.total),
    });
    return q;
  });
  return getQuotation(auth, created.id);
}

const notDraft = () =>
  conflict(
    'Only draft quotations can be changed; copy it to make a revision',
    'QUOTATION_NOT_DRAFT',
  );

export async function updateQuotation(
  auth: AuthContext,
  id: string,
  input: QuotationInput,
  meta: RequestMeta,
) {
  const existing = await auth.db.quotation.findFirst({ where: { id } });
  if (!existing) throw notFound('Quotation');
  if (existing.status !== 'DRAFT') throw notDraft();
  const draft = await prepareDraft(auth, input);
  await auth.db.$transaction(async (tx) => {
    // Only while it is still a draft: a send at the same moment wins and this edit is refused.
    const updated = await tx.quotation.updateMany({
      where: { id, status: 'DRAFT' },
      data: draft.header,
    });
    if (updated.count === 0) throw notDraft();
    await tx.quotationLine.deleteMany({ where: { quotationId: id } });
    await tx.quotationLine.createMany({
      data: draft.lines.map((l) => ({ ...l, tenantId: auth.tenantId, quotationId: id })),
    });
    await auditByUser(tx, auth, meta, 'quotation.updated', 'quotation', id, {
      title: draft.header.title,
      total: money(draft.header.total),
    });
  });
  return getQuotation(auth, id);
}

export async function deleteQuotation(auth: AuthContext, id: string, meta: RequestMeta) {
  const existing = await auth.db.quotation.findFirst({ where: { id } });
  if (!existing) throw notFound('Quotation');
  await auth.db.$transaction(async (tx) => {
    const deleted = await tx.quotation.deleteMany({ where: { id, status: 'DRAFT' } });
    if (deleted.count === 0) {
      throw conflict(
        'Only drafts can be deleted; cancel a sent quotation instead',
        'QUOTATION_NOT_DRAFT',
      );
    }
    await auditByUser(tx, auth, meta, 'quotation.deleted', 'quotation', id, {
      title: existing.title,
      total: money(existing.total),
    });
  });
}

/** A new draft with the same customer, title, notes and lines (prices as quoted). */
export async function copyQuotation(auth: AuthContext, id: string, meta: RequestMeta) {
  const source = await auth.db.quotation.findFirst({
    where: { id },
    include: { lines: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!source) throw notFound('Quotation');
  const today = await workspaceToday(auth.db);
  const draft = await prepareDraft(auth, {
    customerId: source.customerId,
    title: source.title,
    currency: source.currency as QuotationInput['currency'],
    validUntil: formatDateOnly(addDays(parseDateOnly(today), COPY_VALID_DAYS)),
    notes: source.notes,
    lines: source.lines.map((l) => ({
      serviceId: l.serviceId,
      linenCategoryId: l.linenCategoryId,
      description: l.description,
      quantity: dec(l.quantity).toString(),
      unit: l.unit,
      unitPrice: money(l.unitPrice),
    })),
  });
  const created = await auth.db.$transaction(async (tx) => {
    const q = await tx.quotation.create({
      data: {
        tenantId: auth.tenantId,
        ...draft.header,
        createdById: auth.userId,
        copiedFromId: source.id,
      },
    });
    await tx.quotationLine.createMany({
      data: draft.lines.map((l) => ({ ...l, tenantId: auth.tenantId, quotationId: q.id })),
    });
    await auditByUser(tx, auth, meta, 'quotation.created', 'quotation', q.id, {
      copiedFrom: source.quotationNumber ?? source.id,
      total: money(q.total),
    });
    return q;
  });
  return getQuotation(auth, created.id);
}

// ── Sending and answers ────────────────────────────────────────────────────

export async function sendQuotation(auth: AuthContext, id: string, meta: RequestMeta) {
  const existing = await auth.db.quotation.findFirst({ where: { id } });
  if (!existing) throw notFound('Quotation');
  if (existing.status !== 'DRAFT')
    throw conflict('This quotation was already sent', 'QUOTATION_NOT_DRAFT');
  const today = await workspaceToday(auth.db);
  if (formatDateOnly(existing.validUntil) < today) {
    throw validationError([
      { path: 'validUntil', message: 'The validity date has passed; change it before sending' },
    ]);
  }
  const issueDate = parseDateOnly(today);
  const number = await auth.db.$transaction(async (tx) => {
    const quotationNumber = await nextDocumentNumber(
      tx,
      auth.tenantId,
      'quotation',
      QUOTATION_PREFIX,
      issueDate,
    );
    const sent = await tx.quotation.updateMany({
      where: { id, status: 'DRAFT' },
      data: {
        status: 'SENT',
        quotationNumber,
        issueDate,
        sentAt: new Date(),
        sentById: auth.userId,
      },
    });
    // Rolling back also returns the number, so issued numbers stay gapless.
    if (sent.count === 0) throw conflict('This quotation was already sent', 'QUOTATION_NOT_DRAFT');
    await auditByUser(tx, auth, meta, 'quotation.sent', 'quotation', id, {
      quotationNumber,
      total: money(existing.total),
      validUntil: formatDateOnly(existing.validUntil),
    });
    return quotationNumber;
  });
  await notifyPortalOfQuotation(auth.tenantId, existing.customerId, id, {
    quotationNumber: number,
    amount: `${existing.currency} ${money(existing.total)}`,
  });
  return getQuotation(auth, id);
}

interface Answer {
  status: 'ACCEPTED' | 'DECLINED';
  channel: 'STAFF' | 'PORTAL';
  note: string | null;
}

/** Records the customer's answer to a sent quotation that is still valid. */
async function answer(
  auth: AuthContext,
  id: string,
  customerId: string | null,
  a: Answer,
  meta: RequestMeta,
) {
  const existing = await auth.db.quotation.findFirst({
    where: { id, ...(customerId ? { customerId, status: { not: 'DRAFT' } } : {}) },
    include: { customer: { select: { name: true } } },
  });
  if (!existing) throw notFound('Quotation');
  const today = await workspaceToday(auth.db);
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.quotation.updateMany({
      where: { id, status: 'SENT', validUntil: { gte: parseDateOnly(today) } },
      data: {
        status: a.status,
        respondedAt: new Date(),
        responseChannel: a.channel,
        respondedById: auth.userId,
        responseNote: a.note,
      },
    });
    if (updated.count === 0) {
      const now = await tx.quotation.findFirstOrThrow({ where: { id } });
      if (now.status === 'SENT') {
        throw new AppError(
          409,
          'QUOTATION_EXPIRED',
          `${now.quotationNumber} expired on ${formatDateOnly(now.validUntil)}; ask for a new quotation`,
        );
      }
      throw conflict(
        now.status === 'DRAFT'
          ? 'This quotation has not been sent yet'
          : `${now.quotationNumber} is already ${now.status.toLowerCase()}`,
        'QUOTATION_NOT_OPEN',
      );
    }
    await auditByUser(
      tx,
      auth,
      meta,
      a.status === 'ACCEPTED' ? 'quotation.accepted' : 'quotation.declined',
      'quotation',
      id,
      { quotationNumber: existing.quotationNumber, channel: a.channel, note: a.note },
    );
  });
  portalChanged(auth.tenantId, existing.customerId, 'quotation', id);
  if (a.channel === 'PORTAL') {
    const params = {
      quotationNumber: existing.quotationNumber ?? '',
      customer: existing.customer.name,
      note: a.note ?? '',
    };
    const accepted = a.status === 'ACCEPTED';
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: await usersWithPermission(auth.tenantId, 'quotations.approve'),
      type: accepted ? 'quotation.accepted' : 'quotation.declined',
      severity: accepted ? 'success' : 'warning',
      title: `${params.customer} ${accepted ? 'accepted' : 'declined'} quotation ${params.quotationNumber}`,
      body: a.note ?? undefined,
      link: `/quotations/${id}`,
      data: { params },
    });
  }
}

export async function recordAcceptance(
  auth: AuthContext,
  id: string,
  note: string | null,
  meta: RequestMeta,
) {
  await answer(auth, id, null, { status: 'ACCEPTED', channel: 'STAFF', note }, meta);
  return getQuotation(auth, id);
}

export async function recordDecline(
  auth: AuthContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  await answer(auth, id, null, { status: 'DECLINED', channel: 'STAFF', note: reason }, meta);
  return getQuotation(auth, id);
}

export async function cancelQuotation(
  auth: AuthContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  const existing = await auth.db.quotation.findFirst({ where: { id } });
  if (!existing) throw notFound('Quotation');
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.quotation.updateMany({
      where: { id, status: 'SENT' },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: reason,
        cancelledById: auth.userId,
      },
    });
    if (updated.count === 0) {
      throw conflict(
        existing.status === 'DRAFT'
          ? 'Delete a draft instead of cancelling it'
          : 'Only a sent quotation awaiting an answer can be cancelled',
        'QUOTATION_NOT_OPEN',
      );
    }
    await auditByUser(tx, auth, meta, 'quotation.cancelled', 'quotation', id, {
      quotationNumber: existing.quotationNumber,
      reason,
    });
  });
  portalChanged(auth.tenantId, existing.customerId, 'quotation', id);
  return getQuotation(auth, id);
}

/**
 * Makes a customer price list from an accepted quotation's priced lines (service and linen type),
 * valid from today. It prices the customer's orders from then on, unless an active contract names
 * another list. Done once per quotation.
 */
export async function convertToPriceList(auth: AuthContext, id: string, meta: RequestMeta) {
  const q = await auth.db.quotation.findFirst({
    where: { id },
    include: { customer: true, lines: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!q) throw notFound('Quotation');
  if (q.status !== 'ACCEPTED') {
    throw conflict('Only an accepted quotation can become a price list', 'QUOTATION_NOT_ACCEPTED');
  }
  const priced = q.lines.filter((l) => l.serviceId && l.linenCategoryId);
  if (!priced.length) {
    throw badRequest('No line names a service and linen type, so there is nothing to price');
  }
  if (q.currency !== q.customer.currency) {
    throw new AppError(
      422,
      'QUOTATION_CURRENCY_MISMATCH',
      `The quotation is in ${q.currency} but ${q.customer.name} is billed in ${q.customer.currency}`,
    );
  }
  const today = await workspaceToday(auth.db);
  await auth.db.$transaction(async (tx) => {
    const claimed = await tx.quotation.updateMany({
      where: { id, status: 'ACCEPTED', convertedAt: null },
      data: { convertedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw conflict('A price list was already made from this quotation', 'QUOTATION_CONVERTED');
    }
    const list = await tx.priceList.create({
      data: {
        tenantId: auth.tenantId,
        name: `${q.customer.name} – ${q.quotationNumber}`.slice(0, 80),
        currency: q.currency,
        customerId: q.customerId,
        isDefault: false,
        isActive: true,
        validFrom: parseDateOnly(today),
        notes: `From quotation ${q.quotationNumber}: ${q.title}`.slice(0, 500),
      },
    });
    await tx.priceListItem.createMany({
      data: priced.map((l) => ({
        tenantId: auth.tenantId,
        priceListId: list.id,
        serviceId: l.serviceId!,
        linenCategoryId: l.linenCategoryId!,
        unit: l.unit,
        unitPrice: l.unitPrice,
      })),
    });
    await tx.quotation.update({ where: { id }, data: { priceListId: list.id } });
    await auditByUser(tx, auth, meta, 'price_list.created', 'price_list', list.id, {
      name: list.name,
      currency: list.currency,
      customerId: list.customerId,
      quotationNumber: q.quotationNumber,
    });
    await auditByUser(tx, auth, meta, 'quotation.converted', 'quotation', id, {
      quotationNumber: q.quotationNumber,
      priceListId: list.id,
      items: priced.length,
    });
  });
  return getQuotation(auth, id);
}

// ── Portal ─────────────────────────────────────────────────────────────────

async function notifyPortalOfQuotation(
  tenantId: string,
  customerId: string,
  id: string,
  params: { quotationNumber: string; amount: string },
) {
  portalChanged(tenantId, customerId, 'quotation', id);
  await notifyUsers({
    tenantId,
    userIds: await portalUsersOf(tenantId, customerId, 'portal_billing.view'),
    type: 'portal.quotation_sent',
    title: `Quotation ${params.quotationNumber} is ready`,
    body: `A quotation of ${params.amount} is waiting for your answer.`,
    link: '/portal/quotations',
    data: { params },
  });
}

/** Sent quotations of the signed-in customer (drafts are internal). */
export async function listPortalQuotations(
  auth: AuthContext,
  q: { page: number; pageSize: number },
) {
  if (!auth.customerId) throw notFound('Customer');
  const where = {
    customerId: auth.customerId,
    status: { not: 'DRAFT' },
  } satisfies Prisma.QuotationWhereInput;
  const [rows, total, today] = await Promise.all([
    auth.db.quotation.findMany({
      where,
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ issueDate: 'desc' }, { quotationNumber: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.quotation.count({ where }),
    workspaceToday(auth.db),
  ]);
  return paginated(
    rows.map((r) => toPortalQuotation(r, today)),
    total,
    q.page,
    q.pageSize,
  );
}

type PortalRow = Prisma.QuotationGetPayload<{ include: { lines: true } }>;

function toPortalQuotation(r: PortalRow, today: string) {
  return {
    id: r.id,
    quotationNumber: r.quotationNumber!,
    status: r.status as 'SENT' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED',
    expired: isExpired(r, today),
    title: r.title,
    currency: r.currency,
    issueDate: formatDateOnly(r.issueDate!),
    validUntil: formatDateOnly(r.validUntil),
    subtotal: money(r.subtotal),
    vatRatePct: money(r.vatRatePct),
    taxTotal: money(r.taxTotal),
    total: money(r.total),
    notes: r.notes,
    respondedAt: r.respondedAt?.toISOString() ?? null,
    responseNote: r.responseNote,
    lines: [...r.lines]
      .sort((x, y) => x.sortOrder - y.sortOrder)
      .map((l) => ({
        description: l.description,
        quantity: dec(l.quantity).toFixed(3),
        unit: l.unit,
        unitPrice: money(l.unitPrice),
        amount: money(l.amount),
      })),
  };
}

/** A sent quotation of the signed-in customer (for the PDF); anything else reads as not found. */
export async function assertOwnQuotation(auth: AuthContext, id: string) {
  if (!auth.customerId) throw notFound('Quotation');
  const q = await auth.db.quotation.findFirst({
    where: { id, customerId: auth.customerId, status: { not: 'DRAFT' } },
    select: { id: true },
  });
  if (!q) throw notFound('Quotation');
}

export async function portalAnswer(
  auth: AuthContext,
  id: string,
  a: { status: 'ACCEPTED' | 'DECLINED'; note: string | null },
  meta: RequestMeta,
) {
  if (!auth.customerId) throw notFound('Quotation');
  await answer(auth, id, auth.customerId, { ...a, channel: 'PORTAL' }, meta);
  const [row, today] = await Promise.all([
    auth.db.quotation.findFirstOrThrow({ where: { id }, include: { lines: true } }),
    workspaceToday(auth.db),
  ]);
  return toPortalQuotation(row, today);
}
