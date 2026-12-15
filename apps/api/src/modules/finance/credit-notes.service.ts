import type { CreditNoteStatus, creditNoteCreateSchema } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { formatDateOnly, localDate, parseDateOnly } from '../../lib/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { dec, money, round2, sum } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { publishPortalInvoice } from '../portal/portal-events.js';
import { invoiceBalance, lockInvoices, nextInvoiceStatus } from './finance.service.js';

/** Numbering prefix of credit notes, e.g. `CN-2026-000001`. */
export const CREDIT_NOTE_PREFIX = 'CN';

const ref = { select: { id: true, code: true, name: true } } as const;
const creditNoteInclude = {
  customer: ref,
  branch: ref,
  invoice: { select: { id: true, invoiceNumber: true } },
} satisfies Prisma.CreditNoteInclude;
type CreditNoteRow = Prisma.CreditNoteGetPayload<{ include: typeof creditNoteInclude }>;

function scope(auth: AuthContext): Prisma.CreditNoteWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

export function toCreditNoteSummary(c: CreditNoteRow) {
  return {
    id: c.id,
    creditNoteNumber: c.creditNoteNumber,
    status: c.status,
    customer: c.customer,
    branch: c.branch,
    invoice: c.invoice,
    currency: c.currency,
    issueDate: formatDateOnly(c.issueDate),
    reason: c.reason,
    subtotal: money(c.subtotal),
    vatRatePct: money(c.vatRatePct),
    taxTotal: money(c.taxTotal),
    total: money(c.total),
    createdAt: c.createdAt.toISOString(),
  };
}

export interface CreditNoteListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: CreditNoteStatus;
  customerId?: string;
  invoiceId?: string;
  from?: string;
  to?: string;
}

function listWhere(auth: AuthContext, q: Omit<CreditNoteListQuery, 'page' | 'pageSize'>) {
  return {
    ...scope(auth),
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.invoiceId ? { invoiceId: q.invoiceId } : {}),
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
            { creditNoteNumber: { contains: q.search, mode: 'insensitive' } },
            { invoice: { invoiceNumber: { contains: q.search, mode: 'insensitive' } } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
            { customer: { code: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  } satisfies Prisma.CreditNoteWhereInput;
}

export async function listCreditNotes(auth: AuthContext, q: CreditNoteListQuery) {
  const where = listWhere(auth, q);
  const [rows, total] = await Promise.all([
    auth.db.creditNote.findMany({
      where,
      include: creditNoteInclude,
      orderBy: [{ issueDate: 'desc' }, { creditNoteNumber: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.creditNote.count({ where }),
  ]);
  return paginated(rows.map(toCreditNoteSummary), total, q.page, q.pageSize);
}

export async function getCreditNote(auth: AuthContext, id: string) {
  const c = await auth.db.creditNote.findFirst({
    where: { id, ...scope(auth) },
    include: {
      ...creditNoteInclude,
      lines: { orderBy: { sortOrder: 'asc' } },
      invoice: {
        select: {
          id: true,
          invoiceNumber: true,
          billingName: true,
          billingAddress: true,
          billingTin: true,
          billingVrn: true,
        },
      },
    },
  });
  if (!c) throw notFound('Credit note');
  const issuer = c.issuedById
    ? await auth.db.user.findFirst({ where: { id: c.issuedById }, select: { name: true } })
    : null;
  return {
    ...toCreditNoteSummary({
      ...c,
      invoice: { id: c.invoice.id, invoiceNumber: c.invoice.invoiceNumber },
    }),
    issuedAt: c.issuedAt.toISOString(),
    issuedBy: issuer?.name ?? null,
    voidedAt: c.voidedAt?.toISOString() ?? null,
    voidReason: c.voidReason,
    // The invoice's billing details were frozen when it was issued.
    billingName: c.invoice.billingName,
    billingAddress: c.invoice.billingAddress,
    billingTin: c.invoice.billingTin,
    billingVrn: c.invoice.billingVrn,
    lines: c.lines.map((l) => ({
      id: l.id,
      description: l.description,
      quantity: dec(l.quantity).toFixed(3),
      unit: l.unit,
      unitPrice: money(l.unitPrice),
      amount: money(l.amount),
    })),
  };
}

/**
 * Issues a credit note against an open invoice: numbered at once, VAT at the invoice's rate, and
 * never more than what is still owed. The invoice is locked while its balance is checked, so a
 * payment or another credit note recorded at the same moment cannot take it below zero.
 */
export async function issueCreditNote(
  auth: AuthContext,
  invoiceId: string,
  input: z.output<typeof creditNoteCreateSchema>,
  meta: RequestMeta,
) {
  const invoice = await auth.db.invoice.findFirst({
    where: { id: invoiceId, ...(auth.allBranches ? {} : { branchId: { in: auth.branchIds } }) },
  });
  if (!invoice) throw notFound('Invoice');
  const settings = await auth.db.tenantSettings.findFirst({ where: {} });
  const localToday = localDate(new Date(), settings?.timezone ?? 'Africa/Dar_es_Salaam');
  const issueDateText = input.issueDate ?? localToday;
  if (issueDateText > localToday) throw badRequest('The issue date cannot be in the future');
  if (invoice.issueDate && issueDateText < formatDateOnly(invoice.issueDate)) {
    throw badRequest('A credit note cannot be dated before its invoice');
  }
  const issueDate = parseDateOnly(issueDateText);

  const lines = input.lines.map((l, i) => {
    const quantity = dec(l.quantity);
    return {
      description: l.description,
      quantity,
      unit: l.unit,
      unitPrice: dec(l.unitPrice),
      amount: round2(quantity.times(l.unitPrice)),
      sortOrder: i,
    };
  });
  if (lines.some((l) => l.amount.lessThanOrEqualTo(0))) {
    throw badRequest('Each line must come to more than 0');
  }
  const subtotal = sum(lines.map((l) => l.amount));
  const vatRate = dec(invoice.vatRatePct);
  const taxTotal = round2(subtotal.times(vatRate).div(100));
  const total = subtotal.plus(taxTotal);

  const note = await auth.db.$transaction(async (tx) => {
    await lockInvoices(tx, auth.tenantId, [invoice.id]);
    const inv = await tx.invoice.findFirstOrThrow({ where: { id: invoice.id } });
    if (inv.status !== 'ISSUED' && inv.status !== 'PARTIALLY_PAID') {
      throw conflict(
        inv.status === 'DRAFT'
          ? 'Draft invoices can still be changed or deleted; credit notes are for issued invoices'
          : `${inv.invoiceNumber ?? 'The invoice'} has nothing left to credit`,
        'INVOICE_NOT_OPEN',
      );
    }
    const owed = invoiceBalance(inv);
    if (total.greaterThan(owed)) {
      throw new AppError(
        422,
        'CREDIT_EXCEEDS_BALANCE',
        `The credit note comes to ${money(total)} with VAT; only ${money(owed)} is still owed on ${inv.invoiceNumber}`,
      );
    }
    const creditNoteNumber = await nextDocumentNumber(
      tx,
      auth.tenantId,
      'credit_note',
      CREDIT_NOTE_PREFIX,
      issueDate,
    );
    const created = await tx.creditNote.create({
      data: {
        tenantId: auth.tenantId,
        branchId: inv.branchId,
        customerId: inv.customerId,
        invoiceId: inv.id,
        creditNoteNumber,
        currency: inv.currency,
        issueDate,
        reason: input.reason,
        subtotal,
        vatRatePct: vatRate,
        taxTotal,
        total,
        issuedById: auth.userId,
      },
    });
    await tx.creditNoteLine.createMany({
      data: lines.map((l) => ({ ...l, tenantId: auth.tenantId, creditNoteId: created.id })),
    });
    const credited = dec(inv.amountCredited).plus(total);
    await tx.invoice.update({
      where: { id: inv.id },
      data: {
        amountCredited: credited,
        status: nextInvoiceStatus(dec(inv.total), dec(inv.amountPaid), credited),
      },
    });
    await auditByUser(tx, auth, meta, 'credit_note.issued', 'credit_note', created.id, {
      creditNoteNumber,
      invoiceNumber: inv.invoiceNumber,
      total: money(total),
      reason: input.reason,
    });
    return created;
  });
  await publishPortalInvoice(auth.tenantId, invoice.id, 'changed');
  return getCreditNote(auth, note.id);
}

/** Voids a credit note: the amount is owed on the invoice again. The note keeps its number. */
export async function voidCreditNote(
  auth: AuthContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  const c = await auth.db.creditNote.findFirst({ where: { id, ...scope(auth) } });
  if (!c) throw notFound('Credit note');
  await auth.db.$transaction(async (tx) => {
    await lockInvoices(tx, auth.tenantId, [c.invoiceId]);
    const voided = await tx.creditNote.updateMany({
      where: { id, status: 'ISSUED' },
      data: { status: 'VOID', voidedAt: new Date(), voidReason: reason, voidedById: auth.userId },
    });
    if (voided.count === 0) throw conflict('This credit note is already void', 'CREDIT_NOTE_VOID');
    const inv = await tx.invoice.findFirstOrThrow({ where: { id: c.invoiceId } });
    const credited = dec(inv.amountCredited).minus(c.total);
    await tx.invoice.update({
      where: { id: inv.id },
      data: {
        amountCredited: credited,
        status: nextInvoiceStatus(dec(inv.total), dec(inv.amountPaid), credited),
      },
    });
    await auditByUser(tx, auth, meta, 'credit_note.voided', 'credit_note', id, {
      creditNoteNumber: c.creditNoteNumber,
      invoiceNumber: inv.invoiceNumber,
      total: money(c.total),
      reason,
    });
  });
  await publishPortalInvoice(auth.tenantId, c.invoiceId, 'changed');
  return getCreditNote(auth, id);
}

/** Credit notes of one invoice, for its detail page. */
export async function creditNotesOfInvoice(db: AuthContext['db'], invoiceId: string) {
  const rows = await db.creditNote.findMany({
    where: { invoiceId },
    orderBy: { creditNoteNumber: 'asc' },
  });
  return rows.map((c) => ({
    id: c.id,
    creditNoteNumber: c.creditNoteNumber,
    status: c.status,
    issueDate: formatDateOnly(c.issueDate),
    reason: c.reason,
    total: money(c.total),
  }));
}
