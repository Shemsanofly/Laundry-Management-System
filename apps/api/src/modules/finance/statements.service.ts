import {
  STATEMENT_MAX_DAYS,
  type CustomerStatementDto,
  type StatementEntryType,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import {
  addDays,
  formatDateOnly,
  localDate,
  parseDateOnly,
  zonedMidnight,
} from '../../lib/dates.js';
import { AppError, notFound, validationError } from '../../lib/errors.js';
import { dec, money, sum, ZERO } from '../../lib/money.js';
import type { TenantDb } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { invoiceBalance } from './finance.service.js';

/**
 * Customer account statements, computed from the documents themselves rather than stored.
 *
 * Every event is dated by its own day in the workspace timezone: an invoice or credit note by its
 * issue date, a payment by the day it was received, and a void by the day it was voided. A voided
 * document therefore keeps its original entry and gains a reversing one, so the opening balance of
 * a period never changes after the fact and a statement printed earlier remains correct.
 *
 * Balance = invoices − credit notes − payments (all in one currency). For a period ending today
 * the closing balance equals the open invoices' balances less unapplied credit.
 */

export interface StatementQuery {
  from?: string;
  to?: string;
  currency?: string;
}

const OPEN_INVOICE = ['ISSUED', 'PARTIALLY_PAID'] as const;

/** Lower rank first among entries of the same day and instant. */
const RANK: Record<StatementEntryType, number> = {
  INVOICE: 0,
  CREDIT_NOTE: 1,
  PAYMENT: 2,
  INVOICE_VOID: 3,
  CREDIT_NOTE_VOID: 4,
  PAYMENT_VOID: 5,
};

interface RawEntry {
  date: string;
  at: Date;
  type: StatementEntryType;
  documentId: string;
  number: string;
  relatedNumber: string | null;
  dueDate: string | null;
  method: string | null;
  reference: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

/**
 * Staff access. Payments belong to the customer, not to a branch, so a statement always covers
 * every branch; users limited to some branches would see invoices they are otherwise not shown.
 */
export async function staffStatement(auth: AuthContext, customerId: string, q: StatementQuery) {
  const customer = await auth.db.customer.findFirst({ where: { id: customerId } });
  if (!customer) throw notFound('Customer');
  if (!auth.allBranches) {
    throw new AppError(
      403,
      'STATEMENT_NEEDS_ALL_BRANCHES',
      'A statement covers every branch; ask a user with access to all branches',
    );
  }
  return buildStatement(auth.db, customer, q);
}

/** Portal access: always the signed-in customer's own account. */
export async function portalStatement(auth: AuthContext, q: StatementQuery) {
  if (!auth.customerId) throw notFound('Customer');
  const customer = await auth.db.customer.findFirst({ where: { id: auth.customerId } });
  if (!customer) throw notFound('Customer');
  return buildStatement(auth.db, customer, q);
}

function monthStart(ymd: string): string {
  return `${ymd.slice(0, 7)}-01`;
}

/** First day of the month two months before `to`, so the default covers three calendar months. */
function defaultFrom(to: string): string {
  const d = parseDateOnly(monthStart(to));
  d.setUTCMonth(d.getUTCMonth() - 2);
  return formatDateOnly(d);
}

async function buildStatement(
  db: TenantDb,
  customer: Prisma.CustomerGetPayload<object>,
  q: StatementQuery,
): Promise<CustomerStatementDto> {
  const settings = await db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  const tz = settings?.timezone ?? 'Africa/Dar_es_Salaam';
  const now = new Date();
  const today = localDate(now, tz);
  const to = q.to ?? today;
  const from = q.from ?? defaultFrom(to);
  if (to > today) {
    throw validationError([{ path: 'to', message: 'A statement cannot end after today' }]);
  }
  if (from > to) {
    throw validationError([
      { path: 'to', message: 'The end date must be on or after the start date' },
    ]);
  }
  const days = (parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / 86_400_000;
  if (days >= STATEMENT_MAX_DAYS) {
    throw validationError([
      {
        path: 'from',
        message: 'A statement can cover at most five years; choose a later start date',
      },
    ]);
  }
  const currency = q.currency ?? customer.currency;
  const customerId = customer.id;

  const fromDate = parseDateOnly(from);
  const toDate = parseDateOnly(to);
  const fromInstant = zonedMidnight(from, tz);
  const endInstant = zonedMidnight(formatDateOnly(addDays(toDate, 1)), tz);
  const issued = { customerId, currency, issueDate: { not: null } } as const;

  const [
    invoicesBefore,
    invoiceVoidsBefore,
    creditsBefore,
    creditVoidsBefore,
    paymentsBefore,
    paymentVoidsBefore,
    invoices,
    voidedInvoices,
    creditNotes,
    voidedCreditNotes,
    payments,
    voidedPayments,
    open,
    unappliedPaid,
    unappliedAllocated,
    invoiceCurrencies,
    paymentCurrencies,
  ] = await Promise.all([
    db.invoice.aggregate({
      where: { ...issued, issueDate: { lt: fromDate } },
      _sum: { total: true },
    }),
    db.invoice.aggregate({
      where: { ...issued, status: 'VOID', voidedAt: { lt: fromInstant } },
      _sum: { total: true },
    }),
    db.creditNote.aggregate({
      where: { customerId, currency, issueDate: { lt: fromDate } },
      _sum: { total: true },
    }),
    db.creditNote.aggregate({
      where: { customerId, currency, status: 'VOID', voidedAt: { lt: fromInstant } },
      _sum: { total: true },
    }),
    db.payment.aggregate({
      where: { customerId, currency, receivedAt: { lt: fromInstant } },
      _sum: { amount: true },
    }),
    db.payment.aggregate({
      where: { customerId, currency, status: 'VOID', voidedAt: { lt: fromInstant } },
      _sum: { amount: true },
    }),
    db.invoice.findMany({
      where: { ...issued, issueDate: { gte: fromDate, lte: toDate } },
      select: invoiceSelect,
    }),
    db.invoice.findMany({
      where: { ...issued, status: 'VOID', voidedAt: { gte: fromInstant, lt: endInstant } },
      select: invoiceSelect,
    }),
    db.creditNote.findMany({
      where: { customerId, currency, issueDate: { gte: fromDate, lte: toDate } },
      select: creditNoteSelect,
    }),
    db.creditNote.findMany({
      where: {
        customerId,
        currency,
        status: 'VOID',
        voidedAt: { gte: fromInstant, lt: endInstant },
      },
      select: creditNoteSelect,
    }),
    db.payment.findMany({
      where: { customerId, currency, receivedAt: { gte: fromInstant, lt: endInstant } },
      select: paymentSelect,
    }),
    db.payment.findMany({
      where: {
        customerId,
        currency,
        status: 'VOID',
        voidedAt: { gte: fromInstant, lt: endInstant },
      },
      select: paymentSelect,
    }),
    db.invoice.findMany({
      where: { customerId, currency, status: { in: [...OPEN_INVOICE] } },
      select: {
        id: true,
        invoiceNumber: true,
        issueDate: true,
        dueDate: true,
        total: true,
        amountPaid: true,
        amountCredited: true,
      },
      orderBy: [{ dueDate: 'asc' }, { invoiceNumber: 'asc' }],
    }),
    db.payment.aggregate({
      where: { customerId, currency, status: 'RECORDED' },
      _sum: { amount: true },
    }),
    db.paymentAllocation.aggregate({
      where: { payment: { customerId, currency, status: 'RECORDED' } },
      _sum: { amount: true },
    }),
    db.invoice.groupBy({ by: ['currency'], where: { customerId, issueDate: { not: null } } }),
    db.payment.groupBy({ by: ['currency'], where: { customerId } }),
  ]);

  const opening = dec(invoicesBefore._sum.total)
    .minus(dec(invoiceVoidsBefore._sum.total))
    .minus(dec(creditsBefore._sum.total))
    .plus(dec(creditVoidsBefore._sum.total))
    .minus(dec(paymentsBefore._sum.amount))
    .plus(dec(paymentVoidsBefore._sum.amount));

  const raw: RawEntry[] = [
    ...invoices.map((i) => ({
      ...blank(formatDateOnly(i.issueDate!), i.issuedAt ?? i.createdAt, 'INVOICE', i.id),
      number: i.invoiceNumber ?? '—',
      dueDate: i.dueDate ? formatDateOnly(i.dueDate) : null,
      debit: dec(i.total),
    })),
    ...voidedInvoices.map((i) => ({
      ...blank(localDate(i.voidedAt!, tz), i.voidedAt!, 'INVOICE_VOID', i.id),
      number: i.invoiceNumber ?? '—',
      credit: dec(i.total),
    })),
    ...creditNotes.map((c) => ({
      ...blank(formatDateOnly(c.issueDate), c.issuedAt, 'CREDIT_NOTE', c.id),
      number: c.creditNoteNumber,
      relatedNumber: c.invoice.invoiceNumber,
      credit: dec(c.total),
    })),
    ...voidedCreditNotes.map((c) => ({
      ...blank(localDate(c.voidedAt!, tz), c.voidedAt!, 'CREDIT_NOTE_VOID', c.id),
      number: c.creditNoteNumber,
      relatedNumber: c.invoice.invoiceNumber,
      debit: dec(c.total),
    })),
    ...payments.map((p) => ({
      ...blank(localDate(p.receivedAt, tz), p.receivedAt, 'PAYMENT', p.id),
      number: p.receiptNumber,
      method: p.method,
      reference: p.reference,
      credit: dec(p.amount),
    })),
    ...voidedPayments.map((p) => ({
      ...blank(localDate(p.voidedAt!, tz), p.voidedAt!, 'PAYMENT_VOID', p.id),
      number: p.receiptNumber,
      method: p.method,
      reference: p.reference,
      debit: dec(p.amount),
    })),
  ];
  raw.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.at.getTime() - b.at.getTime() ||
      RANK[a.type] - RANK[b.type] ||
      a.number.localeCompare(b.number),
  );

  let running = opening;
  const entries = raw.map((e) => {
    running = running.plus(e.debit).minus(e.credit);
    return {
      date: e.date,
      type: e.type,
      documentId: e.documentId,
      number: e.number,
      relatedNumber: e.relatedNumber,
      dueDate: e.dueDate,
      method: e.method,
      reference: e.reference,
      debit: money(e.debit),
      credit: money(e.credit),
      balance: money(running),
    };
  });

  const todayDate = parseDateOnly(today);
  const aging = {
    current: ZERO,
    days1to30: ZERO,
    days31to60: ZERO,
    days61to90: ZERO,
    over90: ZERO,
  };
  const openInvoices = open.map((i) => {
    const balance = invoiceBalance(i);
    const late = i.dueDate
      ? Math.round((todayDate.getTime() - i.dueDate.getTime()) / 86_400_000)
      : 0;
    const key =
      late <= 0
        ? 'current'
        : late <= 30
          ? 'days1to30'
          : late <= 60
            ? 'days31to60'
            : late <= 90
              ? 'days61to90'
              : 'over90';
    aging[key] = aging[key].plus(balance);
    return {
      id: i.id,
      invoiceNumber: i.invoiceNumber ?? '—',
      issueDate: i.issueDate ? formatDateOnly(i.issueDate) : '',
      dueDate: i.dueDate ? formatDateOnly(i.dueDate) : null,
      total: money(i.total),
      balance: money(balance),
      daysOverdue: Math.max(0, late),
    };
  });

  const currencies = [
    ...new Set([
      customer.currency,
      currency,
      ...invoiceCurrencies.map((r) => r.currency),
      ...paymentCurrencies.map((r) => r.currency),
    ]),
  ].sort();

  return {
    customer: {
      id: customer.id,
      code: customer.code,
      name: customer.name,
      billingAddress: customer.billingAddress,
      city: customer.city,
      tin: customer.tin,
      vrn: customer.vrn,
    },
    currency,
    currencies,
    from,
    to,
    generatedAt: now.toISOString(),
    openingBalance: money(opening),
    totalDebits: money(sum(raw.map((e) => e.debit))),
    totalCredits: money(sum(raw.map((e) => e.credit))),
    closingBalance: money(running),
    entries,
    asOf: today,
    openInvoices,
    aging: {
      current: money(aging.current),
      days1to30: money(aging.days1to30),
      days31to60: money(aging.days31to60),
      days61to90: money(aging.days61to90),
      over90: money(aging.over90),
    },
    unapplied: money(dec(unappliedPaid._sum.amount).minus(dec(unappliedAllocated._sum.amount))),
  };
}

const invoiceSelect = {
  id: true,
  invoiceNumber: true,
  issueDate: true,
  dueDate: true,
  total: true,
  issuedAt: true,
  createdAt: true,
  voidedAt: true,
} satisfies Prisma.InvoiceSelect;

const creditNoteSelect = {
  id: true,
  creditNoteNumber: true,
  issueDate: true,
  total: true,
  issuedAt: true,
  voidedAt: true,
  invoice: { select: { invoiceNumber: true } },
} satisfies Prisma.CreditNoteSelect;

const paymentSelect = {
  id: true,
  receiptNumber: true,
  method: true,
  reference: true,
  amount: true,
  receivedAt: true,
  voidedAt: true,
} satisfies Prisma.PaymentSelect;

function blank(date: string, at: Date, type: StatementEntryType, documentId: string): RawEntry {
  return {
    date,
    at,
    type,
    documentId,
    number: '',
    relatedNumber: null,
    dueDate: null,
    method: null,
    reference: null,
    debit: ZERO,
    credit: ZERO,
  };
}
