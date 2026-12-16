import {
  INVOICEABLE_STATUSES,
  type invoiceCreateSchema,
  type paymentCreateSchema,
} from '@linenflow/shared';
import { Prisma, type InvoiceStatus } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import {
  addDays,
  dateOnlyOrNull,
  formatDateOnly,
  localDate,
  parseDateOnly,
} from '../../lib/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { dec, money, round2, sum, ZERO } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  billableQuantity,
  effectiveUnitPrice,
  lineTotal,
  performTransition,
  publishOrderEffects,
} from '../orders/orders.service.js';
import { portalChanged, publishPortalInvoice } from '../portal/portal-events.js';
import { enqueueInvoiceMessage } from '../messaging/messaging.service.js';
import { creditNotesOfInvoice } from './credit-notes.service.js';

const ref = { select: { id: true, code: true, name: true } } as const;
const OPEN: InvoiceStatus[] = ['ISSUED', 'PARTIALLY_PAID'];

// ── Invoices ───────────────────────────────────────────────────────────────

const invoiceInclude = { customer: ref, branch: ref } satisfies Prisma.InvoiceInclude;
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

function invoiceScope(auth: AuthContext): Prisma.InvoiceWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

function today() {
  return parseDateOnly(formatDateOnly(new Date()));
}

/** What is still owed on an invoice: its total less payments and issued credit notes. */
export function invoiceBalance(i: {
  total: Prisma.Decimal.Value;
  amountPaid: Prisma.Decimal.Value;
  amountCredited: Prisma.Decimal.Value;
}) {
  return dec(i.total).minus(i.amountPaid).minus(i.amountCredited);
}

export function toInvoiceSummary(i: InvoiceRow) {
  const balance = invoiceBalance(i);
  return {
    id: i.id,
    invoiceNumber: i.invoiceNumber,
    status: i.status,
    customer: i.customer,
    branch: i.branch,
    currency: i.currency,
    issueDate: dateOnlyOrNull(i.issueDate),
    dueDate: dateOnlyOrNull(i.dueDate),
    total: money(i.total),
    amountPaid: money(i.amountPaid),
    amountCredited: money(i.amountCredited),
    balance: money(i.status === 'VOID' ? ZERO : balance),
    isOverdue: OPEN.includes(i.status) && !!i.dueDate && i.dueDate < today(),
    createdAt: i.createdAt.toISOString(),
  };
}

export interface InvoiceListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: InvoiceStatus;
  customerId?: string;
  overdue?: boolean;
  from?: string;
  to?: string;
}

function invoiceWhere(auth: AuthContext, q: Omit<InvoiceListQuery, 'page' | 'pageSize'>) {
  return {
    ...invoiceScope(auth),
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.overdue ? { status: { in: OPEN }, dueDate: { lt: today() } } : {}),
    ...(q.from || q.to
      ? {
          issueDate: {
            ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
            ...(q.to ? { lte: parseDateOnly(q.to) } : {}),
          },
        }
      : {}),
    ...(q.search
      ? {
          OR: [
            { invoiceNumber: { contains: q.search, mode: 'insensitive' } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
            { customer: { code: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  } satisfies Prisma.InvoiceWhereInput;
}

export async function listInvoices(auth: AuthContext, q: InvoiceListQuery) {
  const where = invoiceWhere(auth, q);
  const [rows, total] = await Promise.all([
    auth.db.invoice.findMany({
      where,
      include: invoiceInclude,
      orderBy: [{ createdAt: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.invoice.count({ where }),
  ]);
  return paginated(rows.map(toInvoiceSummary), total, q.page, q.pageSize);
}

async function loadInvoice(db: AuthContext['db'] | TenantTx, auth: AuthContext, id: string) {
  const i = await db.invoice.findFirst({
    where: { id, ...invoiceScope(auth) },
    include: invoiceInclude,
  });
  if (!i) throw notFound('Invoice');
  return i;
}

export async function getInvoice(auth: AuthContext, id: string) {
  const i = await loadInvoice(auth.db, auth, id);
  const [lines, orders, allocations, creditNotes, recurringRun] = await Promise.all([
    auth.db.invoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } }),
    auth.db.laundryOrder.findMany({
      where: { invoiceId: id },
      select: { id: true, orderNumber: true, status: true },
      orderBy: { orderNumber: 'asc' },
    }),
    auth.db.paymentAllocation.findMany({
      where: { invoiceId: id, payment: { status: 'RECORDED' } },
      include: { payment: true },
      orderBy: { createdAt: 'asc' },
    }),
    creditNotesOfInvoice(auth.db, id),
    auth.db.recurringInvoiceRun.findFirst({
      where: { invoiceId: id },
      select: {
        periodStart: true,
        periodEnd: true,
        recurringInvoice: { select: { id: true, name: true } },
      },
    }),
  ]);
  return {
    ...toInvoiceSummary(i),
    subtotal: money(i.subtotal),
    vatRatePct: money(i.vatRatePct),
    taxTotal: money(i.taxTotal),
    notes: i.notes,
    billingName: i.billingName,
    billingAddress: i.billingAddress,
    billingTin: i.billingTin,
    billingVrn: i.billingVrn,
    issuedAt: i.issuedAt?.toISOString() ?? null,
    voidedAt: i.voidedAt?.toISOString() ?? null,
    voidReason: i.voidReason,
    lines: lines.map((l) => ({
      id: l.id,
      orderId: l.orderId,
      description: l.description,
      quantity: dec(l.quantity).toFixed(3),
      unit: l.unit,
      unitPrice: money(l.unitPrice),
      amount: money(l.amount),
    })),
    orders,
    recurring: recurringRun
      ? {
          id: recurringRun.recurringInvoice.id,
          name: recurringRun.recurringInvoice.name,
          periodStart: formatDateOnly(recurringRun.periodStart),
          periodEnd: formatDateOnly(recurringRun.periodEnd),
        }
      : null,
    payments: allocations.map((a) => ({
      paymentId: a.paymentId,
      receiptNumber: a.payment.receiptNumber,
      method: a.payment.method,
      receivedAt: a.payment.receivedAt.toISOString(),
      amount: money(a.amount),
    })),
    creditNotes,
  };
}

export async function createInvoice(
  auth: AuthContext,
  input: z.output<typeof invoiceCreateSchema>,
  meta: RequestMeta,
) {
  const id = await draftInvoice(
    auth,
    { customerId: input.customerId, orderIds: input.orderIds, notes: input.notes ?? null },
    meta,
  );
  return getInvoice(auth, id);
}

/** A charge on an invoice that does not come from an order (e.g. a recurring fixed fee). */
export interface ExtraInvoiceLine {
  description: string;
  quantity: Prisma.Decimal;
  unit: 'pcs' | 'kg';
  unitPrice: Prisma.Decimal;
}

export interface DraftInvoiceParams {
  customerId: string;
  orderIds: string[];
  /** The invoice's branch: required when there are no orders, and must match theirs if given. */
  branchId?: string;
  extraLines?: ExtraInvoiceLine[];
  notes: string | null;
  /** Added to the `invoice.created` audit entry. */
  audit?: Record<string, string | number | null>;
  /** Runs in the transaction that creates the invoice; throwing rolls the invoice back. */
  onCreated?: (tx: TenantTx, invoiceId: string) => Promise<void>;
}

/**
 * Drafts an invoice from delivered orders of one customer and branch and/or extra lines, with
 * VAT at the workspace rate. Returns the new invoice's id.
 */
export async function draftInvoice(
  auth: AuthContext,
  input: DraftInvoiceParams,
  meta: RequestMeta,
): Promise<string> {
  const customer = await auth.db.customer.findFirst({ where: { id: input.customerId } });
  if (!customer) throw badRequest('Customer not found');
  const ids = [...new Set(input.orderIds)];
  const orders = await auth.db.laundryOrder.findMany({
    where: {
      id: { in: ids },
      ...(auth.allBranches ? {} : { branchId: { in: auth.branchIds } }),
    },
    include: {
      items: {
        include: {
          service: { select: { name: true } },
          linenCategory: { select: { name: true, standardWeightKg: true } },
        },
        orderBy: { sortOrder: 'asc' },
      },
    },
    orderBy: { orderNumber: 'asc' },
  });
  if (orders.length !== ids.length) throw badRequest('One of the orders was not found');
  for (const o of orders) {
    if (o.customerId !== customer.id)
      throw badRequest(`${o.orderNumber} belongs to another customer`);
    if (!INVOICEABLE_STATUSES.includes(o.status)) {
      throw conflict(`${o.orderNumber} has not been delivered yet`, 'ORDER_NOT_DELIVERED');
    }
    if (o.invoiceId) throw conflict(`${o.orderNumber} is already invoiced`, 'ORDER_INVOICED');
    if (o.currency !== customer.currency) throw badRequest(`${o.orderNumber} is in ${o.currency}`);
    if (o.items.some((i) => i.unit === 'KG' && i.weightKg === null)) {
      throw new AppError(
        422,
        'WEIGHT_REQUIRED',
        `Record the weight of the per-kg items on ${o.orderNumber} before invoicing`,
      );
    }
  }
  const branchIds = new Set(orders.map((o) => o.branchId));
  if (branchIds.size > 1) throw badRequest('Invoice orders from one branch at a time');
  const branchId = input.branchId ?? orders[0]?.branchId;
  if (!branchId) throw badRequest('Select a branch');
  if (orders.length && orders[0]!.branchId !== branchId)
    throw badRequest('Invoice orders from one branch at a time');
  if (!orders.length) {
    if (!auth.allBranches && !auth.branchIds.includes(branchId)) throw notFound('Branch');
    const branch = await auth.db.branch.findFirst({
      where: { id: branchId },
      select: { id: true },
    });
    if (!branch) throw notFound('Branch');
  }
  const settings = await auth.db.tenantSettings.findFirst({ where: {} });
  const vatRate = settings?.vatEnabled ? dec(settings.vatRatePercent) : ZERO;

  const lines: Prisma.InvoiceLineUncheckedCreateInput[] = [];
  for (const o of orders) {
    for (const item of o.items) {
      const priced = { ...item, standardWeightKg: item.linenCategory.standardWeightKg };
      const qty = billableQuantity(priced);
      if (qty.isZero()) continue;
      lines.push({
        tenantId: auth.tenantId,
        invoiceId: '',
        orderId: o.id,
        description: `${o.orderNumber} · ${item.linenCategory.name} · ${item.service.name}${o.isExpress ? ' (express)' : ''}`,
        quantity: qty,
        unit: item.unit === 'KG' ? 'kg' : 'pcs',
        unitPrice: effectiveUnitPrice(priced, o.isExpress),
        amount: lineTotal(priced, o.isExpress),
        sortOrder: lines.length,
      });
    }
  }
  for (const l of input.extraLines ?? []) {
    lines.push({
      tenantId: auth.tenantId,
      invoiceId: '',
      orderId: null,
      description: l.description,
      quantity: l.quantity,
      unit: l.unit,
      unitPrice: l.unitPrice,
      amount: round2(l.quantity.times(l.unitPrice)),
      sortOrder: lines.length,
    });
  }
  if (!lines.length) throw badRequest('The selected orders have nothing to bill');
  const subtotal = sum(lines.map((l) => l.amount as Prisma.Decimal));
  const taxTotal = round2(subtotal.times(vatRate).div(100));

  const invoice = await auth.db.$transaction(async (tx) => {
    const inv = await tx.invoice.create({
      data: {
        tenantId: auth.tenantId,
        branchId,
        customerId: customer.id,
        currency: customer.currency,
        subtotal,
        vatRatePct: vatRate,
        taxTotal,
        total: subtotal.plus(taxTotal),
        notes: input.notes,
        createdById: auth.userId,
      },
    });
    await tx.invoiceLine.createMany({ data: lines.map((l) => ({ ...l, invoiceId: inv.id })) });
    // Only link orders that are still free: protects against two drafts racing for one order.
    const linked = await tx.laundryOrder.updateMany({
      where: { id: { in: ids }, invoiceId: null },
      data: { invoiceId: inv.id },
    });
    if (linked.count !== ids.length) {
      throw conflict('One of the orders was invoiced by someone else', 'ORDER_INVOICED');
    }
    await auditByUser(tx, auth, meta, 'invoice.created', 'invoice', inv.id, {
      customerId: customer.id,
      orders: ids.length,
      total: money(inv.total),
      ...input.audit,
    });
    if (input.onCreated) await input.onCreated(tx, inv.id);
    return inv;
  });
  return invoice.id;
}

export async function updateInvoice(
  auth: AuthContext,
  id: string,
  input: { notes?: string | null },
  meta: RequestMeta,
) {
  const inv = await loadInvoice(auth.db, auth, id);
  if (inv.status !== 'DRAFT') throw conflict('Issued invoices cannot be changed', 'INVOICE_ISSUED');
  await auth.db.$transaction(async (tx) => {
    await tx.invoice.update({ where: { id }, data: { notes: input.notes ?? null } });
    await auditByUser(tx, auth, meta, 'invoice.updated', 'invoice', id, { fields: ['notes'] });
  });
  return getInvoice(auth, id);
}

export async function deleteDraft(auth: AuthContext, id: string, meta: RequestMeta) {
  const inv = await loadInvoice(auth.db, auth, id);
  if (inv.status !== 'DRAFT') {
    throw conflict(
      'Issued invoices cannot be deleted. Void the invoice instead.',
      'INVOICE_ISSUED',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.laundryOrder.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } });
    await tx.invoice.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'invoice.draft_deleted', 'invoice', id, {
      customerId: inv.customerId,
    });
  });
}

/**
 * Issues a draft: assigns the next invoice number, freezes the billing details and due date, and
 * completes delivered orders on it.
 */
export async function issueInvoice(
  auth: AuthContext,
  id: string,
  input: { issueDate?: string },
  meta: RequestMeta,
) {
  const inv = await loadInvoice(auth.db, auth, id);
  if (inv.status !== 'DRAFT')
    throw conflict('This invoice has already been issued', 'INVOICE_ISSUED');
  const customer = await auth.db.customer.findFirstOrThrow({ where: { id: inv.customerId } });
  const settings = await auth.db.tenantSettings.findFirst({ where: {} });
  // "Today" is the workspace's calendar day, not the server's (UTC) one.
  const localToday = localDate(new Date(), settings?.timezone ?? 'Africa/Dar_es_Salaam');
  if (input.issueDate && input.issueDate > localToday)
    throw badRequest('The issue date cannot be in the future');
  const issueDate = parseDateOnly(input.issueDate ?? localToday);
  const effects = await auth.db.$transaction(async (tx) => {
    const invoiceNumber = await nextDocumentNumber(
      tx,
      auth.tenantId,
      'invoice',
      settings?.invoicePrefix ?? 'INV',
      issueDate,
    );
    const updated = await tx.invoice.updateMany({
      where: { id, status: 'DRAFT' },
      data: {
        invoiceNumber,
        status: 'ISSUED',
        issueDate,
        dueDate: addDays(issueDate, customer.paymentTermsDays),
        issuedAt: new Date(),
        issuedById: auth.userId,
        billingName: customer.name,
        billingAddress: [customer.billingAddress, customer.city].filter(Boolean).join(', ') || null,
        billingTin: customer.tin,
        billingVrn: customer.vrn,
      },
    });
    if (updated.count === 0)
      throw conflict('This invoice has already been issued', 'INVOICE_ISSUED');
    const delivered = await tx.laundryOrder.findMany({
      where: { invoiceId: id, status: 'DELIVERED' },
    });
    const out = [];
    for (const o of delivered) {
      out.push(
        await performTransition(tx, auth, o, 'COMPLETED', { note: `Invoiced on ${invoiceNumber}` }),
      );
    }
    await auditByUser(tx, auth, meta, 'invoice.issued', 'invoice', id, {
      invoiceNumber,
      total: money(inv.total),
    });
    return out;
  });
  for (const e of effects) await publishOrderEffects(auth, e);
  await publishPortalInvoice(auth.tenantId, id, 'issued');
  await enqueueInvoiceMessage(auth.tenantId, id, 'invoice.issued');
  return getInvoice(auth, id);
}

export async function voidInvoice(
  auth: AuthContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  const inv = await loadInvoice(auth.db, auth, id);
  if (!OPEN.includes(inv.status) && inv.status !== 'PAID' && inv.status !== 'CREDITED') {
    throw conflict('Only issued invoices can be voided', 'INVOICE_NOT_ISSUED');
  }
  if (dec(inv.amountCredited).greaterThan(0)) {
    throw conflict(
      'Credit notes reduce this invoice. Void those credit notes first.',
      'INVOICE_HAS_CREDIT_NOTES',
    );
  }
  if (dec(inv.amountPaid).greaterThan(0)) {
    throw conflict(
      'Payments are allocated to this invoice. Void those payments first.',
      'INVOICE_HAS_PAYMENTS',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.invoice.update({
      where: { id },
      data: { status: 'VOID', voidedAt: new Date(), voidReason: reason },
    });
    // The orders can be invoiced again.
    await tx.laundryOrder.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } });
    await auditByUser(tx, auth, meta, 'invoice.voided', 'invoice', id, {
      invoiceNumber: inv.invoiceNumber,
      reason,
    });
  });
  await publishPortalInvoice(auth.tenantId, id, 'changed');
  return getInvoice(auth, id);
}

// ── Payments ───────────────────────────────────────────────────────────────

const paymentInclude = {
  customer: ref,
  allocations: { include: { invoice: { select: { invoiceNumber: true } } } },
} satisfies Prisma.PaymentInclude;
type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export function toPaymentDto(p: PaymentRow) {
  const allocated = p.status === 'VOID' ? ZERO : sum(p.allocations.map((a) => a.amount));
  return {
    id: p.id,
    receiptNumber: p.receiptNumber,
    customer: p.customer,
    amount: money(p.amount),
    currency: p.currency,
    method: p.method,
    reference: p.reference,
    receivedAt: p.receivedAt.toISOString(),
    notes: p.notes,
    status: p.status,
    allocated: money(allocated),
    unapplied: money(p.status === 'VOID' ? ZERO : dec(p.amount).minus(allocated)),
    allocations: p.allocations.map((a) => ({
      invoiceId: a.invoiceId,
      invoiceNumber: a.invoice.invoiceNumber,
      amount: money(a.amount),
    })),
    voidedAt: p.voidedAt?.toISOString() ?? null,
    voidReason: p.voidReason,
    createdAt: p.createdAt.toISOString(),
  };
}

export async function listPayments(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    search?: string;
    customerId?: string;
    method?: PaymentRow['method'];
    status?: PaymentRow['status'];
    from?: string;
    to?: string;
  },
) {
  const where: Prisma.PaymentWhereInput = {
    ...(q.search
      ? {
          OR: [
            { receiptNumber: { contains: q.search, mode: 'insensitive' } },
            { reference: { contains: q.search, mode: 'insensitive' } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.method ? { method: q.method } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.from || q.to
      ? {
          receivedAt: {
            ...(q.from ? { gte: new Date(q.from) } : {}),
            ...(q.to ? { lte: new Date(q.to) } : {}),
          },
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.payment.findMany({
      where,
      include: paymentInclude,
      orderBy: { receivedAt: 'desc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.payment.count({ where }),
  ]);
  return paginated(rows.map(toPaymentDto), total, q.page, q.pageSize);
}

export async function getPayment(auth: AuthContext, id: string) {
  const p = await auth.db.payment.findFirst({ where: { id }, include: paymentInclude });
  if (!p) throw notFound('Payment');
  return toPaymentDto(p);
}

/**
 * Locks invoice rows for the rest of the transaction so concurrent payments and credit notes
 * cannot take an invoice below zero.
 */
export async function lockInvoices(tx: TenantTx, tenantId: string, ids: string[]) {
  if (!ids.length) return;
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "tenantId" = ${tenantId} AND id IN (${Prisma.join(ids)}) FOR UPDATE`;
}

/**
 * The status of an issued invoice from what was paid and credited: settled invoices are PAID, or
 * CREDITED when credit notes settled them with nothing paid.
 */
export function nextInvoiceStatus(
  total: Prisma.Decimal,
  paid: Prisma.Decimal,
  credited: Prisma.Decimal = ZERO,
): InvoiceStatus {
  if (paid.plus(credited).greaterThanOrEqualTo(total)) {
    return paid.greaterThan(0) ? 'PAID' : 'CREDITED';
  }
  return paid.greaterThan(0) ? 'PARTIALLY_PAID' : 'ISSUED';
}

async function allocate(
  tx: TenantTx,
  tenantId: string,
  payment: { id: string; customerId: string; currency: string; amount: Prisma.Decimal.Value },
  allocations: { invoiceId: string; amount: string }[],
) {
  const ids = allocations.map((a) => a.invoiceId);
  if (new Set(ids).size !== ids.length) throw badRequest('An invoice appears twice');
  await lockInvoices(tx, tenantId, ids);
  const invoices = await tx.invoice.findMany({ where: { id: { in: ids } } });
  const already = await tx.paymentAllocation.aggregate({
    where: { paymentId: payment.id },
    _sum: { amount: true },
  });
  const newTotal = sum(allocations.map((a) => a.amount));
  if (dec(already._sum.amount).plus(newTotal).greaterThan(dec(payment.amount))) {
    throw badRequest('Allocations cannot exceed the payment amount');
  }
  for (const a of allocations) {
    const inv = invoices.find((i) => i.id === a.invoiceId);
    if (!inv || inv.customerId !== payment.customerId) {
      throw badRequest('Allocate only to this customer’s invoices');
    }
    if (!OPEN.includes(inv.status)) {
      throw conflict(
        `${inv.invoiceNumber ?? 'The invoice'} is not open for payment`,
        'INVOICE_NOT_OPEN',
      );
    }
    if (inv.currency !== payment.currency) throw badRequest('The invoice is in another currency');
    const balance = invoiceBalance(inv);
    if (dec(a.amount).greaterThan(balance)) {
      throw badRequest(`${inv.invoiceNumber} has only ${money(balance)} outstanding`);
    }
    const existing = await tx.paymentAllocation.findFirst({
      where: { paymentId: payment.id, invoiceId: inv.id },
    });
    if (existing) {
      await tx.paymentAllocation.update({
        where: { id: existing.id },
        data: { amount: dec(existing.amount).plus(a.amount) },
      });
    } else {
      await tx.paymentAllocation.create({
        data: {
          tenantId,
          paymentId: payment.id,
          invoiceId: inv.id,
          amount: a.amount,
        },
      });
    }
    const paid = dec(inv.amountPaid).plus(a.amount);
    await tx.invoice.update({
      where: { id: inv.id },
      data: {
        amountPaid: paid,
        status: nextInvoiceStatus(dec(inv.total), paid, dec(inv.amountCredited)),
      },
    });
  }
}

export interface PaymentWrite {
  customerId: string;
  amount: string;
  currency: string;
  method: PaymentRow['method'];
  reference: string | null;
  receivedAt: Date;
  notes: string | null;
  idempotencyKey: string;
  /** Null when the system records it (a confirmed mobile-money payment). */
  recordedById: string | null;
  allocations: { invoiceId: string; amount: string }[];
}

/**
 * Records a payment with a new receipt number and applies it to invoices (locking them), inside
 * the caller's transaction. The caller writes the audit entry. Used by manual payments and by
 * confirmed mobile-money payments, so both update balances and statuses the same way.
 */
export async function writePayment(tx: TenantTx, tenantId: string, input: PaymentWrite) {
  const receiptNumber = await nextDocumentNumber(tx, tenantId, 'receipt', 'RCT');
  const p = await tx.payment.create({
    data: {
      tenantId,
      receiptNumber,
      customerId: input.customerId,
      amount: input.amount,
      currency: input.currency,
      method: input.method,
      reference: input.reference,
      receivedAt: input.receivedAt,
      notes: input.notes,
      idempotencyKey: input.idempotencyKey,
      recordedById: input.recordedById,
    },
  });
  if (input.allocations.length) await allocate(tx, tenantId, p, input.allocations);
  return p;
}

export async function recordPayment(
  auth: AuthContext,
  input: z.output<typeof paymentCreateSchema>,
  meta: RequestMeta,
) {
  const existing = await auth.db.payment.findFirst({
    where: { idempotencyKey: input.idempotencyKey },
    include: paymentInclude,
  });
  if (existing) {
    // A retried submission: return the payment already recorded instead of recording it twice.
    if (
      existing.customerId !== input.customerId ||
      !dec(existing.amount).equals(dec(input.amount))
    ) {
      throw conflict(
        'This request key was already used for another payment',
        'IDEMPOTENCY_CONFLICT',
      );
    }
    return toPaymentDto(existing);
  }
  const customer = await auth.db.customer.findFirst({ where: { id: input.customerId } });
  if (!customer) throw badRequest('Customer not found');
  try {
    const payment = await auth.db.$transaction(async (tx) => {
      const p = await writePayment(tx, auth.tenantId, {
        customerId: customer.id,
        amount: input.amount,
        currency: customer.currency,
        method: input.method,
        reference: input.reference ?? null,
        receivedAt: new Date(input.receivedAt),
        notes: input.notes ?? null,
        idempotencyKey: input.idempotencyKey,
        recordedById: auth.userId,
        allocations: input.allocations,
      });
      await auditByUser(tx, auth, meta, 'payment.recorded', 'payment', p.id, {
        receiptNumber: p.receiptNumber,
        amount: money(p.amount),
        method: p.method,
        allocations: input.allocations.length,
      });
      return p;
    });
    portalChanged(auth.tenantId, payment.customerId, 'payment', payment.id);
    return getPayment(auth, payment.id);
  } catch (err) {
    if (isUniqueViolation(err, 'idempotencyKey')) {
      throw conflict('This payment is already being recorded', 'IDEMPOTENCY_CONFLICT');
    }
    throw err;
  }
}

export async function allocatePayment(
  auth: AuthContext,
  id: string,
  allocations: { invoiceId: string; amount: string }[],
  meta: RequestMeta,
) {
  const p = await auth.db.payment.findFirst({ where: { id } });
  if (!p) throw notFound('Payment');
  if (p.status !== 'RECORDED') throw conflict('This payment is void', 'PAYMENT_VOID');
  await auth.db.$transaction(async (tx) => {
    await allocate(tx, auth.tenantId, p, allocations);
    await auditByUser(tx, auth, meta, 'payment.allocated', 'payment', id, {
      allocations: allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })),
    });
  });
  return getPayment(auth, id);
}

/** Voids a payment and takes its allocations back off the invoices. */
export async function voidPayment(
  auth: AuthContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  const p = await auth.db.payment.findFirst({ where: { id }, include: { allocations: true } });
  if (!p) throw notFound('Payment');
  if (p.status === 'VOID') throw conflict('This payment is already void', 'PAYMENT_VOID');
  await auth.db.$transaction(async (tx) => {
    await lockInvoices(
      tx,
      auth.tenantId,
      p.allocations.map((a) => a.invoiceId),
    );
    for (const a of p.allocations) {
      const inv = await tx.invoice.findFirstOrThrow({ where: { id: a.invoiceId } });
      const paid = dec(inv.amountPaid).minus(a.amount);
      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          amountPaid: paid,
          status:
            inv.status === 'VOID'
              ? 'VOID'
              : nextInvoiceStatus(dec(inv.total), paid, dec(inv.amountCredited)),
        },
      });
    }
    await tx.payment.update({
      where: { id },
      data: { status: 'VOID', voidedAt: new Date(), voidReason: reason },
    });
    await auditByUser(tx, auth, meta, 'payment.voided', 'payment', id, {
      receiptNumber: p.receiptNumber,
      amount: money(p.amount),
      reason,
    });
  });
  portalChanged(auth.tenantId, p.customerId, 'payment', id);
  return getPayment(auth, id);
}

/** Open invoices of a customer, oldest first (for the payment allocation form). */
export async function openInvoicesFor(auth: AuthContext, customerId: string) {
  const customer = await auth.db.customer.findFirst({
    where: { id: customerId },
    select: { id: true },
  });
  if (!customer) throw notFound('Customer');
  const rows = await auth.db.invoice.findMany({
    where: { customerId, status: { in: OPEN } },
    include: invoiceInclude,
    orderBy: [{ dueDate: 'asc' }, { invoiceNumber: 'asc' }],
  });
  return { data: rows.map(toInvoiceSummary) };
}
