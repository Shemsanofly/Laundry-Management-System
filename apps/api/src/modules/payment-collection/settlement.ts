/**
 * Settling mobile-money payment requests from provider callbacks (webhooks) and status queries.
 *
 * Security rules (docs/PAYMENTS.md):
 *  - The callback's signature is checked over the exact raw body before anything in it is used.
 *  - The workspace is never taken from the callback: it comes from the stored request the event
 *    refers to (by our `externalId`, or the provider's reference), and the request must belong to
 *    the provider whose endpoint received the callback.
 *  - Every event is stored once (unique provider + event key) with phone numbers masked; replays
 *    and duplicates are no-ops. Processing locks the event and the request rows, so concurrent
 *    duplicates record at most one payment (the payment's idempotency key backs this up).
 *  - A success is recorded only when the amount and currency match the request exactly.
 */
import { createHash } from 'node:crypto';
import type { NotificationParams, AuditAction } from '@linenflow/shared';
import type { PaymentRequest, Prisma } from '@prisma/client';
import {
  configuredPaymentProviders,
  getPaymentProvider,
  type PaymentProvider,
  type ProviderEvent,
  type WebhookHeaders,
} from '../../integrations/payments/provider.js';
import { recordAudit } from '../../lib/audit.js';
import { badRequest, notFound, unauthorized } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { dec, money } from '../../lib/money.js';
import { isUniqueViolation, prisma } from '../../lib/prisma.js';
import { usersWithPermission } from '../../lib/recipients.js';
import { tenantDb, type TenantTx } from '../../lib/tenant-db.js';
import { writePayment } from '../finance/finance.service.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { portalChanged } from '../portal/portal-events.js';
import { OPEN_STATUSES } from './payment-collection.service.js';
import { redactPayload, storablePayload } from './redact.js';

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

export type EventOutcome =
  | 'RECORDED'
  | 'RECORDED_AS_CREDIT'
  | 'FAILED'
  | 'NOTED'
  | 'DUPLICATE'
  | 'UNMATCHED'
  | 'AMOUNT_MISMATCH'
  | 'LATE_SUCCESS'
  | 'KEY_CONFLICT'
  | 'IGNORED'
  | 'SIGNATURE_INVALID'
  | 'UNREADABLE';

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** A provider's event id, kept within the column; long ids are hashed. */
function eventKeyOf(event: ProviderEvent, payloadHash: string, index: number): string {
  const key = event.eventKey?.trim();
  if (!key) return `body:${payloadHash}:${index}`;
  return key.length <= 150 ? `id:${key}` : `idh:${sha256(key)}`;
}

/** Finds the request an event refers to, only among the provider's own requests. */
async function findRequest(provider: string, event: ProviderEvent) {
  if (event.externalId) {
    const r = await prisma.paymentRequest.findUnique({
      where: { externalId: event.externalId.slice(0, 64) },
    });
    return r && r.provider === provider ? r : null;
  }
  if (event.providerReference) {
    return prisma.paymentRequest.findFirst({
      where: { provider, providerReference: event.providerReference.slice(0, 120) },
    });
  }
  return null;
}

interface Settled {
  outcome: EventOutcome;
  request?: PaymentRequest;
  paymentId?: string;
  receiptNumber?: string;
  invoiceNumber?: string | null;
  /** Amount the provider reported, when it differs from the request. */
  reported?: string | null;
}

const SYSTEM = { type: 'SYSTEM' } as const;

/**
 * Applies one event to its request inside a transaction that locks the event row and the request
 * row, so the same success can never record two payments.
 */
async function settle(
  provider: PaymentProvider,
  eventId: bigint,
  requestId: string,
  tenantId: string,
  event: ProviderEvent,
): Promise<Settled> {
  const db = tenantDb(tenantId);
  try {
    return await db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ processedAt: Date | null }[]>`
        SELECT "processedAt" FROM "PaymentProviderEvent" WHERE id = ${eventId} FOR UPDATE`;
      if (!row || row.processedAt) return { outcome: 'DUPLICATE' as const };
      await tx.$queryRaw`SELECT id FROM "PaymentRequest" WHERE "tenantId" = ${tenantId} AND id = ${requestId} FOR UPDATE`;
      const request = await tx.paymentRequest.findFirstOrThrow({ where: { id: requestId } });
      const result = await apply(tx, provider, request, event);
      await tx.paymentProviderEvent.update({
        where: { id: eventId },
        data: { processedAt: new Date(), outcome: result.outcome },
      });
      return result;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // The event and request rows are locked, so a second success for the same request reads it
    // as SUCCEEDED and never reaches the payment insert. A unique violation is a duplicate only
    // when the request already carries its payment; anything else (a payment holding this
    // request's key) must not hide a real payment: it is flagged for review instead.
    const request = await prisma.paymentRequest.findFirst({ where: { id: requestId, tenantId } });
    if (request?.status === 'SUCCEEDED' && request.paymentId) {
      await prisma.paymentProviderEvent.updateMany({
        where: { id: eventId, processedAt: null },
        data: { processedAt: new Date(), outcome: 'DUPLICATE' },
      });
      return { outcome: 'DUPLICATE', request };
    }
    await db.$transaction(async (tx) => {
      await recordAudit(tx, {
        tenantId,
        actor: SYSTEM,
        action: 'payment_request.review',
        entityType: 'payment_request',
        entityId: requestId,
        changes: {
          provider: provider.key,
          externalId: request?.externalId ?? null,
          reason: 'KEY_CONFLICT',
          providerTransactionId: event.providerTransactionId?.slice(0, 80) ?? null,
        },
      });
      await tx.paymentRequest.updateMany({
        where: { id: requestId, tenantId },
        data: {
          failureCode: 'KEY_CONFLICT',
          failureMessage:
            'The provider confirmed this payment but it could not be recorded. Check it.',
          version: { increment: 1 },
        },
      });
      await tx.paymentProviderEvent.updateMany({
        where: { id: eventId, processedAt: null },
        data: { processedAt: new Date(), outcome: 'KEY_CONFLICT' },
      });
    });
    logger.error(
      { provider: provider.key, paymentRequestId: requestId },
      'mobile-money success could not be recorded: payment key already used',
    );
    return {
      outcome: 'KEY_CONFLICT',
      request: request ?? undefined,
      reported: event.amount ?? null,
    };
  }
}

async function apply(
  tx: TenantTx,
  provider: PaymentProvider,
  request: PaymentRequest,
  event: ProviderEvent,
): Promise<Settled> {
  const tenantId = request.tenantId;
  const isOpen = OPEN_STATUSES.includes(request.status);
  const audit = (action: AuditAction, changes: Record<string, unknown>) =>
    recordAudit(tx, {
      tenantId,
      actor: SYSTEM,
      action,
      entityType: 'payment_request',
      entityId: request.id,
      changes: { provider: provider.key, externalId: request.externalId, ...changes },
    });

  if (event.outcome === 'PENDING') return { outcome: 'NOTED', request };

  if (!isOpen) {
    if (event.outcome === 'SUCCEEDED' && request.status !== 'SUCCEEDED') {
      // The customer paid after the request was cancelled, expired or failed here. The money
      // may have moved, so staff must check and record it by hand; it is not recorded blindly.
      await audit('payment_request.review', {
        reason: 'LATE_SUCCESS',
        status: request.status,
        providerTransactionId: event.providerTransactionId?.slice(0, 80) ?? null,
      });
      return { outcome: 'LATE_SUCCESS', request, reported: event.amount ?? null };
    }
    return { outcome: event.outcome === 'SUCCEEDED' ? 'DUPLICATE' : 'IGNORED', request };
  }

  if (event.outcome === 'FAILED') {
    const failureCode = (event.failureCode?.trim() || 'PROVIDER_FAILED').slice(0, 60);
    const updated = await tx.paymentRequest.update({
      where: { id: request.id },
      data: {
        status: 'FAILED',
        failureCode,
        completedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await audit('payment_request.failed', { failureCode, stage: 'callback' });
    return { outcome: 'FAILED', request: updated };
  }

  // SUCCEEDED: the amount and currency must match what was requested.
  const amountOk =
    !!event.amount && MONEY.test(event.amount.trim()) && dec(event.amount).equals(request.amount);
  const currencyOk = !event.currency || event.currency.trim().toUpperCase() === request.currency;
  if (!amountOk || !currencyOk) {
    await tx.paymentRequest.update({
      where: { id: request.id },
      data: {
        failureCode: 'AMOUNT_MISMATCH',
        failureMessage: 'The provider confirmed a different amount or currency. Check it.',
        version: { increment: 1 },
      },
    });
    await audit('payment_request.review', {
      reason: 'AMOUNT_MISMATCH',
      expected: `${request.currency} ${money(request.amount)}`,
      reported: `${event.currency ?? '?'} ${event.amount ?? '?'}`.slice(0, 40),
    });
    return { outcome: 'AMOUNT_MISMATCH', request, reported: event.amount ?? null };
  }

  // Apply to the invoice what is still owed on it; anything more stays as customer credit.
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "tenantId" = ${tenantId} AND id = ${request.invoiceId} FOR UPDATE`;
  const invoice = await tx.invoice.findFirstOrThrow({ where: { id: request.invoiceId } });
  const balance = dec(invoice.total).minus(invoice.amountPaid).minus(invoice.amountCredited);
  const canApply =
    (invoice.status === 'ISSUED' || invoice.status === 'PARTIALLY_PAID') &&
    invoice.currency === request.currency &&
    balance.greaterThan(0);
  const applied = canApply
    ? balance.lessThan(request.amount)
      ? balance
      : dec(request.amount)
    : null;
  const reference = (
    event.providerTransactionId?.trim() ||
    request.providerReference ||
    request.externalId
  ).slice(0, 80);
  const payment = await writePayment(tx, tenantId, {
    customerId: request.customerId,
    amount: money(request.amount),
    currency: request.currency,
    method: 'MOBILE_MONEY',
    reference,
    receivedAt: new Date(),
    notes: `Mobile money via ${provider.displayName}, request ${request.externalId}`,
    idempotencyKey: `mm-${request.externalId}`,
    recordedById: null,
    allocations: applied ? [{ invoiceId: invoice.id, amount: money(applied) }] : [],
  });
  const updated = await tx.paymentRequest.update({
    where: { id: request.id },
    data: {
      status: 'SUCCEEDED',
      paymentId: payment.id,
      completedAt: new Date(),
      failureCode: null,
      failureMessage: null,
      providerReference:
        request.providerReference ?? event.providerReference?.slice(0, 120) ?? null,
      version: { increment: 1 },
    },
  });
  await recordAudit(tx, {
    tenantId,
    actor: SYSTEM,
    action: 'payment.recorded',
    entityType: 'payment',
    entityId: payment.id,
    changes: {
      receiptNumber: payment.receiptNumber,
      amount: money(payment.amount),
      method: payment.method,
      allocations: applied ? 1 : 0,
      paymentRequestId: request.id,
    },
  });
  await audit('payment_request.succeeded', {
    paymentId: payment.id,
    receiptNumber: payment.receiptNumber,
    reference,
  });
  const full = !!applied && applied.equals(request.amount);
  return {
    outcome: full ? 'RECORDED' : 'RECORDED_AS_CREDIT',
    request: updated,
    paymentId: payment.id,
    receiptNumber: payment.receiptNumber,
    invoiceNumber: invoice.invoiceNumber,
  };
}

/** In-app notices after the transaction committed (side effects never roll back a payment). */
async function announce(provider: PaymentProvider, s: Settled): Promise<void> {
  const r = s.request;
  if (!r) return;
  const invoice =
    s.invoiceNumber ??
    (
      await prisma.invoice.findFirst({
        where: { id: r.invoiceId, tenantId: r.tenantId },
        select: { invoiceNumber: true },
      })
    )?.invoiceNumber ??
    '';
  const params: NotificationParams = {
    invoice,
    amount: money(r.amount),
    currency: r.currency,
    provider: provider.displayName,
  };
  const base = {
    tenantId: r.tenantId,
    link: `/invoices/${r.invoiceId}`,
    data: { paymentRequestId: r.id, invoiceId: r.invoiceId },
  };
  if (s.outcome === 'RECORDED' || s.outcome === 'RECORDED_AS_CREDIT') {
    portalChanged(r.tenantId, r.customerId, 'payment', s.paymentId!);
    await notifyUsers({
      ...base,
      userIds: [r.requestedById],
      type: 'payment_request.succeeded',
      severity: 'success',
      title: `Mobile-money payment received for ${invoice}`,
      body: `${r.currency} ${params.amount} via ${provider.displayName}, receipt ${s.receiptNumber}.`,
      params: { ...params, receipt: s.receiptNumber ?? '' },
    });
  }
  if (s.outcome === 'FAILED') {
    await notifyUsers({
      ...base,
      userIds: [r.requestedById],
      type: 'payment_request.failed',
      severity: 'warning',
      title: `Mobile-money request for ${invoice} failed`,
      body: `${r.currency} ${params.amount} via ${provider.displayName} was not paid.`,
      params,
    });
  }
  if (
    s.outcome === 'AMOUNT_MISMATCH' ||
    s.outcome === 'LATE_SUCCESS' ||
    s.outcome === 'KEY_CONFLICT' ||
    s.outcome === 'RECORDED_AS_CREDIT'
  ) {
    const staff = await usersWithPermission(r.tenantId, 'payments.approve');
    await notifyUsers({
      ...base,
      userIds: [r.requestedById, ...staff],
      type: 'payment_request.review',
      severity: 'critical',
      title: `Check a mobile-money payment for ${invoice}`,
      body:
        s.outcome === 'RECORDED_AS_CREDIT'
          ? 'The payment was recorded but the invoice no longer owed all of it; the rest is customer credit.'
          : s.outcome === 'LATE_SUCCESS'
            ? 'The provider confirmed a payment for a request that was no longer open. It was not recorded.'
            : s.outcome === 'KEY_CONFLICT'
              ? 'The provider confirmed the payment, but another payment already uses its key. It was not recorded.'
              : 'The provider confirmed a different amount or currency. It was not recorded.',
      params: { ...params, reason: s.outcome },
    });
  }
}

interface StoredEvent {
  id: bigint;
  processedAt: Date | null;
  signatureValid: boolean;
  payloadHash: string;
}

const storedSelect = { id: true, processedAt: true, signatureValid: true, payloadHash: true };

/** Stores an event once; returns the stored row (an existing one on a replay). */
async function storeEvent(data: Prisma.PaymentProviderEventUncheckedCreateInput) {
  try {
    const row: StoredEvent = await prisma.paymentProviderEvent.create({
      data,
      select: storedSelect,
    });
    return { row, replay: false };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const row = await prisma.paymentProviderEvent.findUnique({
      where: { provider_eventKey: { provider: data.provider, eventKey: data.eventKey } },
      select: storedSelect,
    });
    if (!row) throw err;
    return { row, replay: true };
  }
}

/**
 * Stores and applies one verified event. A replay of an event that was already processed is a
 * no-op; a replay of one whose processing never finished is processed (under the same locks).
 */
export async function ingestEvent(
  provider: PaymentProvider,
  event: ProviderEvent,
  eventKey: string,
  payloadHash: string,
  payload: Prisma.InputJsonValue,
): Promise<EventOutcome> {
  const request = await findRequest(provider.key, event);
  const { row, replay } = await storeEvent({
    provider: provider.key,
    eventKey,
    paymentRequestId: request?.id ?? null,
    payloadHash,
    payload,
    signatureValid: true,
  });
  if (replay && row.payloadHash !== payloadHash) {
    // Same event id, different body: the first one stands; worth a look but not an error.
    logger.warn({ provider: provider.key, eventId: String(row.id) }, 'payment event id reused');
  }
  if (row.processedAt || !row.signatureValid) return 'DUPLICATE';
  if (!request) {
    await prisma.paymentProviderEvent.updateMany({
      where: { id: row.id, processedAt: null },
      data: { processedAt: new Date(), outcome: 'UNMATCHED' },
    });
    logger.warn({ provider: provider.key }, 'payment callback did not match any request');
    return 'UNMATCHED';
  }
  const settled = await settle(provider, row.id, request.id, request.tenantId, event);
  if (settled.outcome !== 'DUPLICATE') {
    await announce(provider, settled).catch((err: unknown) =>
      logger.error({ err, provider: provider.key }, 'payment notification failed'),
    );
  }
  return settled.outcome;
}

export interface WebhookResponse {
  status: number;
  body: unknown;
}

/** Handles `POST /payment-collection/webhooks/:provider`. */
export async function handleWebhook(
  providerKey: string,
  rawBody: Buffer,
  headers: WebhookHeaders,
): Promise<WebhookResponse> {
  const provider = getPaymentProvider(providerKey);
  if (!provider || !configuredPaymentProviders().includes(provider)) {
    throw notFound('Payment provider');
  }
  const payloadHash = sha256(rawBody);

  let valid = false;
  try {
    valid = (await provider.verifyWebhook(rawBody, headers)).valid === true;
  } catch {
    valid = false;
  }
  if (!valid) {
    // Not stored: anyone can send these, and a row per attempt would let them fill the table.
    // The log line (hash and size, never the body) is the record.
    logger.warn(
      { provider: provider.key, payloadHash, bytes: rawBody.length },
      'payment callback with an invalid signature',
    );
    throw unauthorized('Invalid callback signature', 'WEBHOOK_SIGNATURE_INVALID');
  }

  let events: ProviderEvent[];
  try {
    events = provider.parseWebhook(rawBody);
  } catch {
    await storeEvent({
      provider: provider.key,
      eventKey: `unreadable:${payloadHash}`,
      payloadHash,
      payload: storablePayload(rawBody) as Prisma.InputJsonValue,
      signatureValid: true,
      processedAt: new Date(),
      outcome: 'UNREADABLE',
    });
    throw badRequest('The callback could not be read');
  }

  const payload = storablePayload(rawBody) as Prisma.InputJsonValue;
  for (const [index, event] of events.slice(0, 50).entries()) {
    await ingestEvent(provider, event, eventKeyOf(event, payloadHash, index), payloadHash, payload);
  }
  return provider.webhookAcknowledgement?.() ?? { status: 200, body: { received: true } };
}

// ── Scheduled reconciliation and expiry ────────────────────────────────────

/** Requests older than this are asked about when the provider supports status queries. */
export const RECONCILE_AFTER_MS = 2 * 60_000;
const BATCH = 200;

export interface PaymentRequestJobSummary {
  queried: number;
  settled: number;
  expired: number;
}

/**
 * One run of the `payment-requests` job: asks providers that support it about requests still
 * open after 2 minutes, then expires requests past their expiry time.
 */
export async function runPaymentRequestJob(
  now = new Date(),
  options: { tenantIds?: string[] } = {},
): Promise<PaymentRequestJobSummary> {
  const summary: PaymentRequestJobSummary = { queried: 0, settled: 0, expired: 0 };
  const tenantFilter = options.tenantIds ? { tenantId: { in: options.tenantIds } } : {};

  for (const provider of configuredPaymentProviders()) {
    if (!provider.queryStatus) continue;
    const open = await prisma.paymentRequest.findMany({
      where: {
        ...tenantFilter,
        provider: provider.key,
        status: { in: OPEN_STATUSES },
        createdAt: { lt: new Date(now.getTime() - RECONCILE_AFTER_MS) },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    for (const r of open) {
      summary.queried += 1;
      try {
        const result = await provider.queryStatus({
          externalId: r.externalId,
          providerReference: r.providerReference,
          amount: money(r.amount),
          currency: r.currency,
        });
        if (result.outcome === 'PENDING') continue;
        const event: ProviderEvent = { ...result, externalId: r.externalId };
        const key = `query:${r.externalId}:${result.outcome}`;
        const payload = redactPayload({
          source: 'status_query',
          ...result,
        }) as Prisma.InputJsonValue;
        const outcome = await ingestEvent(provider, event, key, sha256(key), payload);
        if (outcome !== 'DUPLICATE' && outcome !== 'NOTED') summary.settled += 1;
      } catch (err) {
        logger.warn(
          { provider: provider.key, requestId: r.id, err: (err as Error)?.name },
          'payment status query failed',
        );
      }
    }
  }

  const overdue = await prisma.paymentRequest.findMany({
    where: { ...tenantFilter, status: { in: OPEN_STATUSES }, expiresAt: { lt: now } },
    orderBy: { expiresAt: 'asc' },
    take: 500,
  });
  for (const r of overdue) {
    const db = tenantDb(r.tenantId);
    const expired = await db.$transaction(async (tx) => {
      const { count } = await tx.paymentRequest.updateMany({
        where: { id: r.id, status: { in: OPEN_STATUSES } },
        data: { status: 'EXPIRED', completedAt: now, version: { increment: 1 } },
      });
      if (!count) return false;
      await recordAudit(tx, {
        tenantId: r.tenantId,
        actor: SYSTEM,
        action: 'payment_request.expired',
        entityType: 'payment_request',
        entityId: r.id,
        changes: { from: r.status, externalId: r.externalId },
      });
      return true;
    });
    if (!expired) continue;
    summary.expired += 1;
    const provider = getPaymentProvider(r.provider);
    const invoice = await prisma.invoice.findFirst({
      where: { id: r.invoiceId, tenantId: r.tenantId },
      select: { invoiceNumber: true },
    });
    const params = {
      invoice: invoice?.invoiceNumber ?? '',
      amount: money(r.amount),
      currency: r.currency,
      provider: provider?.displayName ?? r.provider,
    };
    await notifyUsers({
      tenantId: r.tenantId,
      userIds: [r.requestedById],
      type: 'payment_request.expired',
      severity: 'info',
      title: `Mobile-money request for ${params.invoice} expired`,
      body: `The customer did not approve ${r.currency} ${params.amount} in time.`,
      link: `/invoices/${r.invoiceId}`,
      data: { paymentRequestId: r.id, invoiceId: r.invoiceId },
      params,
    });
  }
  return summary;
}
