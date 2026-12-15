import { randomBytes } from 'node:crypto';
import {
  normalizeTanzanianPhone,
  type PaymentCollectionStatusDto,
  type PaymentRequestDto,
  type paymentRequestCreateSchema,
} from '@linenflow/shared';
import type { Prisma, PaymentRequestStatus } from '@prisma/client';
import type { z } from 'zod';
import {
  configuredPaymentProviders,
  getPaymentProvider,
  type InitiateResult,
  type PaymentProvider,
} from '../../integrations/payments/provider.js';
import { auditByUser } from '../../lib/audit.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { dec, money, sum } from '../../lib/money.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { isPlatformFlagOn } from '../../lib/platform-flags.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';

/** How long the customer has to approve the prompt before the request expires. */
export const PAYMENT_REQUEST_TTL_MS = 10 * 60_000;
export const OPEN_STATUSES: PaymentRequestStatus[] = ['PENDING', 'SUBMITTED'];

// ── Availability ───────────────────────────────────────────────────────────

function providerDto(p: PaymentProvider) {
  return {
    key: p.key,
    displayName: p.displayName,
    wallets: [...p.wallets],
    currencies: [...p.currencies],
  };
}

/** Whether this workspace can request mobile-money payments now, and through which providers. */
export async function collectionStatus(auth: AuthContext): Promise<PaymentCollectionStatusDto> {
  const planIncludes = auth.features.mobileMoneyPayments;
  const platformEnabled = await isPlatformFlagOn('paymentCollection');
  const providers = configuredPaymentProviders();
  const available = planIncludes && platformEnabled && providers.length > 0;
  return {
    available,
    planIncludes,
    platformEnabled,
    providerConfigured: providers.length > 0,
    providers: available ? providers.map(providerDto) : [],
  };
}

async function assertCollectionOn() {
  if (!(await isPlatformFlagOn('paymentCollection'))) {
    throw new AppError(
      409,
      'PAYMENT_COLLECTION_DISABLED',
      'Mobile-money payment collection is switched off for now',
    );
  }
}

function availableProvider(key: string): PaymentProvider {
  const provider = getPaymentProvider(key);
  let ok = false;
  try {
    ok = !!provider?.configured();
  } catch {
    ok = false;
  }
  if (!provider || !ok) throw badRequest('This payment provider is not available');
  return provider;
}

// ── DTOs ───────────────────────────────────────────────────────────────────

export const requestInclude = {
  invoice: { select: { id: true, invoiceNumber: true } },
  customer: { select: { id: true, code: true, name: true } },
  payment: { select: { id: true, receiptNumber: true } },
} satisfies Prisma.PaymentRequestInclude;
type RequestRow = Prisma.PaymentRequestGetPayload<{ include: typeof requestInclude }>;

function toRequestDto(r: RequestRow, users: Map<string, string>): PaymentRequestDto {
  return {
    id: r.id,
    status: r.status,
    provider: r.provider,
    providerName: getPaymentProvider(r.provider)?.displayName ?? r.provider,
    wallet: r.wallet as PaymentRequestDto['wallet'],
    msisdn: r.msisdn,
    amount: money(r.amount),
    currency: r.currency,
    externalId: r.externalId,
    providerReference: r.providerReference,
    failureCode: r.failureCode,
    failureMessage: r.failureMessage,
    invoice: r.invoice,
    customer: r.customer,
    requestedBy: users.has(r.requestedById)
      ? { id: r.requestedById, name: users.get(r.requestedById)! }
      : null,
    payment: r.payment,
    expiresAt: r.expiresAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  };
}

async function toDtos(auth: AuthContext, rows: RequestRow[]): Promise<PaymentRequestDto[]> {
  const ids = [...new Set(rows.map((r) => r.requestedById))];
  const users = ids.length
    ? await auth.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => toRequestDto(r, names));
}

/** Requests follow the branch restrictions of their invoice. */
function requestScope(auth: AuthContext): Prisma.PaymentRequestWhereInput {
  return auth.allBranches ? {} : { invoice: { branchId: { in: auth.branchIds } } };
}

function invoiceScope(auth: AuthContext): Prisma.InvoiceWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

// ── Queries ────────────────────────────────────────────────────────────────

export async function listRequests(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    search?: string;
    status?: PaymentRequestStatus;
    customerId?: string;
    invoiceId?: string;
  },
) {
  const where: Prisma.PaymentRequestWhereInput = {
    ...requestScope(auth),
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.invoiceId ? { invoiceId: q.invoiceId } : {}),
    ...(q.search
      ? {
          OR: [
            { externalId: { contains: q.search, mode: 'insensitive' } },
            { providerReference: { contains: q.search, mode: 'insensitive' } },
            { invoice: { invoiceNumber: { contains: q.search, mode: 'insensitive' } } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.paymentRequest.findMany({
      where,
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.paymentRequest.count({ where }),
  ]);
  return paginated(await toDtos(auth, rows), total, q.page, q.pageSize);
}

export async function getRequest(auth: AuthContext, id: string): Promise<PaymentRequestDto> {
  const row = await auth.db.paymentRequest.findFirst({
    where: { id, ...requestScope(auth) },
    include: requestInclude,
  });
  if (!row) throw notFound('Payment request');
  return (await toDtos(auth, [row]))[0]!;
}

/** The number to prefill: the invoice contact's phone, else the primary contact's, else the customer's. */
async function suggestedMsisdn(auth: AuthContext, customerId: string): Promise<string | null> {
  const [contacts, customer] = await Promise.all([
    auth.db.customerContact.findMany({
      where: { customerId, phone: { not: null } },
      select: { phone: true, receivesInvoices: true, isPrimary: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    }),
    auth.db.customer.findFirst({ where: { id: customerId }, select: { phone: true } }),
  ]);
  const ordered = [
    ...contacts.filter((c) => c.receivesInvoices),
    ...contacts.filter((c) => c.isPrimary),
    ...contacts,
  ].map((c) => c.phone);
  for (const phone of [...ordered, customer?.phone]) {
    const normalized = phone ? normalizeTanzanianPhone(phone) : null;
    if (normalized) return normalized;
  }
  return null;
}

export async function invoiceRequests(auth: AuthContext, invoiceId: string) {
  const invoice = await auth.db.invoice.findFirst({
    where: { id: invoiceId, ...invoiceScope(auth) },
    select: { id: true, customerId: true },
  });
  if (!invoice) throw notFound('Invoice');
  const rows = await auth.db.paymentRequest.findMany({
    where: { invoiceId },
    include: requestInclude,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return {
    data: await toDtos(auth, rows),
    suggestedMsisdn: await suggestedMsisdn(auth, invoice.customerId),
  };
}

// ── Commands ───────────────────────────────────────────────────────────────

/** Our reference for a request: `LF` and 22 hex characters (short enough for any provider). */
function newExternalId(): string {
  return `LF${randomBytes(11).toString('hex').toUpperCase()}`;
}

export async function createRequest(
  auth: AuthContext,
  input: z.output<typeof paymentRequestCreateSchema>,
  meta: RequestMeta,
): Promise<PaymentRequestDto> {
  await assertCollectionOn();
  const provider = availableProvider(input.provider);
  const wallet = input.wallet ?? provider.wallets[0]!;
  if (!provider.wallets.includes(wallet)) {
    throw badRequest('This provider does not collect from the chosen wallet');
  }

  const created = await auth.db.$transaction(async (tx) => {
    // Lock the invoice so two requests cannot together ask for more than is owed.
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "tenantId" = ${auth.tenantId} AND id = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.invoice.findFirst({
      where: { id: input.invoiceId, ...invoiceScope(auth) },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        currency: true,
        total: true,
        amountPaid: true,
        amountCredited: true,
        customerId: true,
      },
    });
    if (!invoice) throw notFound('Invoice');
    if (invoice.status !== 'ISSUED' && invoice.status !== 'PARTIALLY_PAID') {
      throw conflict(
        'Only an issued invoice with a balance can be paid by mobile money',
        'INVOICE_NOT_OPEN',
      );
    }
    if (!provider.currencies.includes(invoice.currency)) {
      throw badRequest(`This provider does not collect payments in ${invoice.currency}`);
    }
    const open = await tx.paymentRequest.findMany({
      where: { invoiceId: invoice.id, status: { in: OPEN_STATUSES } },
      select: { amount: true },
    });
    const available = dec(invoice.total)
      .minus(invoice.amountPaid)
      .minus(invoice.amountCredited)
      .minus(sum(open.map((o) => o.amount)));
    if (dec(input.amount).greaterThan(available)) {
      if (open.length) {
        throw badRequest(
          `At most ${money(available)} can be requested while other requests are open`,
        );
      }
      throw badRequest(`At most ${money(available)} is outstanding on this invoice`);
    }
    const request = await tx.paymentRequest.create({
      data: {
        tenantId: auth.tenantId,
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        provider: provider.key,
        wallet,
        msisdn: input.msisdn,
        amount: input.amount,
        currency: invoice.currency,
        externalId: newExternalId(),
        requestedById: auth.userId,
        expiresAt: new Date(Date.now() + PAYMENT_REQUEST_TTL_MS),
      },
    });
    await auditByUser(tx, auth, meta, 'payment_request.created', 'payment_request', request.id, {
      invoiceNumber: invoice.invoiceNumber,
      provider: provider.key,
      wallet,
      amount: money(request.amount),
      currency: request.currency,
      externalId: request.externalId,
    });
    return { request, invoiceNumber: invoice.invoiceNumber };
  });

  // The provider is called outside any transaction: no row lock is held while we wait on it.
  const { request } = created;
  let result: InitiateResult | null = null;
  try {
    result = await provider.initiate({
      externalId: request.externalId,
      msisdn: request.msisdn,
      amount: money(request.amount),
      currency: request.currency,
      description: `Invoice ${created.invoiceNumber ?? ''}`.trim(),
      wallet,
    });
  } catch (err) {
    // The outcome is unknown (the provider may have prompted the customer): the request stays
    // PENDING until a callback, a status query or expiry settles it.
    logger.warn(
      { provider: provider.key, requestId: request.id, err: (err as Error)?.name },
      'payment provider initiate failed',
    );
  }

  if (!result) {
    await auth.db.paymentRequest.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: {
        failureCode: 'INITIATE_NO_ANSWER',
        failureMessage: 'The provider did not answer. Wait for the outcome before asking again.',
      },
    });
  } else if (result.status === 'SUBMITTED') {
    // A fast callback may already have settled the request: only move it forward from PENDING.
    await auth.db.paymentRequest.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: {
        status: 'SUBMITTED',
        providerReference: result.providerReference?.slice(0, 120) ?? null,
        version: { increment: 1 },
      },
    });
  } else {
    const updated = await auth.db.paymentRequest.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: {
        status: 'FAILED',
        providerReference: result.providerReference?.slice(0, 120) ?? null,
        failureCode: (result.failureCode ?? 'REJECTED').slice(0, 60),
        failureMessage: result.failureMessage?.slice(0, 255) ?? null,
        completedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (updated.count) {
      await auditByUser(
        auth.db,
        auth,
        meta,
        'payment_request.failed',
        'payment_request',
        request.id,
        {
          failureCode: (result.failureCode ?? 'REJECTED').slice(0, 60),
          stage: 'initiate',
        },
      );
    }
  }
  return getRequest(auth, request.id);
}

/**
 * Cancels a request in LinenFlow only. Providers offer no reliable way to withdraw a prompt
 * already on the customer's phone; if the customer still pays, the confirmation is not recorded
 * automatically and staff are alerted to review it.
 */
export async function cancelRequest(
  auth: AuthContext,
  id: string,
  meta: RequestMeta,
): Promise<PaymentRequestDto> {
  const existing = await auth.db.paymentRequest.findFirst({
    where: { id, ...requestScope(auth) },
    select: { id: true },
  });
  if (!existing) throw notFound('Payment request');
  await auth.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PaymentRequest" WHERE "tenantId" = ${auth.tenantId} AND id = ${id} FOR UPDATE`;
    const r = await tx.paymentRequest.findFirstOrThrow({ where: { id } });
    if (!OPEN_STATUSES.includes(r.status)) {
      throw conflict('Only a pending request can be cancelled', 'PAYMENT_REQUEST_CLOSED');
    }
    await tx.paymentRequest.update({
      where: { id },
      data: { status: 'CANCELLED', completedAt: new Date(), version: { increment: 1 } },
    });
    await auditByUser(tx, auth, meta, 'payment_request.cancelled', 'payment_request', id, {
      from: r.status,
      scope: 'local',
    });
  });
  return getRequest(auth, id);
}
