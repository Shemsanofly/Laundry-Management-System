/**
 * Sends queued customer messages (OutboundMessage rows) through the channel adapters.
 *
 * Every minute (one API instance at a time, see lib/jobs.ts):
 *  1. messages left in SENDING for 10 minutes (a crashed run) go back to the queue;
 *  2. messages still waiting after 24 hours are SKIPPED as EXPIRED (news that late is noise);
 *  3. due messages are claimed one by one with a conditional update (QUEUED → SENDING), so two
 *     runs never send the same message, then checked again (the workspace may have switched the
 *     channel off, the contact may have withdrawn consent …: SKIPPED with the reason) and sent;
 *  4. a send that fails is FAILED; when the provider says it may work later it is retried with
 *     exponential backoff (2, 8, 32, 128 minutes) up to 5 attempts; permanent failures are not;
 *  5. once a day, the text of messages older than 90 days is erased and the number masked; the
 *     metadata (event, status, dates, provider id) stays for the log.
 */
import { maskPhone } from '@linenflow/shared';
import type { OutboundMessage, Prisma } from '@prisma/client';
import { ChannelSendError } from '../../integrations/messaging/channel.js';
import { channelAdapter } from '../../integrations/messaging/registry.js';
import { loadEntitlements, type Entitlements } from '../../lib/entitlements.js';
import { scheduleJob } from '../../lib/jobs.js';
import { logger } from '../../lib/logger.js';
import { platformFlags } from '../../lib/platform-flags.js';
import { prisma } from '../../lib/prisma.js';
import {
  CHANNEL_CONFIG,
  channelUnavailable,
  enabledEvents,
  isCustomerMessageEvent,
} from './messaging.service.js';

export const MAX_ATTEMPTS = 5;
export const STALE_SENDING_MS = 10 * 60_000;
export const EXPIRE_AFTER_MS = 24 * 3600_000;
export const RETENTION_DAYS = 90;
const BACKOFF_BASE_MS = 2 * 60_000;
const BATCH = 100;

/** Reason codes stored in `error` for messages the job stops (the web app translates them). */
const SKIP = { EXPIRED: 'EXPIRED', INTERRUPTED: 'INTERRUPTED' } as const;

/** Delay before attempt n + 1 after n failed attempts: 2, 8, 32, 128 minutes. */
export function backoffMs(attempts: number): number {
  return BACKOFF_BASE_MS * 4 ** Math.max(0, attempts - 1);
}

export interface OutboundRunOptions {
  /** Limit the run to these workspaces (tests). Default: every workspace. */
  tenantIds?: string[];
  limit?: number;
  /** Purge old message bodies now. Default: once per day on unscoped runs. */
  purge?: boolean;
}

export interface OutboundSummary {
  requeued: number;
  expired: number;
  sent: number;
  failed: number;
  retrying: number;
  skipped: number;
  purged: number;
}

function dueWhere(now: Date): Prisma.OutboundMessageWhereInput {
  return {
    OR: [
      { status: 'QUEUED', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      { status: 'FAILED', nextAttemptAt: { not: null, lte: now }, attempts: { lt: MAX_ATTEMPTS } },
    ],
  };
}

interface TenantState {
  live: boolean;
  ent: Entitlements;
  settings: Awaited<ReturnType<typeof prisma.tenantSettings.findUnique>>;
}

async function tenantState(cache: Map<string, TenantState>, tenantId: string) {
  let state = cache.get(tenantId);
  if (!state) {
    const [tenant, ent, settings] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { status: true } }),
      loadEntitlements(tenantId),
      prisma.tenantSettings.findUnique({ where: { tenantId } }),
    ]);
    state = {
      live: Boolean(tenant && ['TRIAL', 'ACTIVE'].includes(tenant.status)),
      ent,
      settings,
    };
    cache.set(tenantId, state);
  }
  return state;
}

/** Why a claimed message must not be sent any more, or null. */
async function skipReason(
  m: OutboundMessage,
  cache: Map<string, TenantState>,
  flags: Awaited<ReturnType<typeof platformFlags>>,
  now: Date,
): Promise<string | null> {
  if (now.getTime() - m.createdAt.getTime() > EXPIRE_AFTER_MS) return 'EXPIRED';
  const state = await tenantState(cache, m.tenantId);
  if (!state.live || state.ent.access === 'inactive') return 'WORKSPACE_INACTIVE';
  if (m.channel === 'EMAIL') return channelAdapter('EMAIL').configured ? null : 'NOT_CONFIGURED';
  const cfg = CHANNEL_CONFIG[m.channel];
  if (!state.settings?.[cfg.setting]) return 'CHANNEL_OFF';
  if (isCustomerMessageEvent(m.event) && !enabledEvents(state.settings).includes(m.event)) {
    return 'EVENT_OFF';
  }
  const unavailable = channelUnavailable(m.channel, state.ent.features, flags);
  if (unavailable) return unavailable;
  if (m.contactId) {
    const contact = await prisma.customerContact.findFirst({
      where: { id: m.contactId, tenantId: m.tenantId },
      select: { phone: true, smsOptIn: true, whatsappOptIn: true },
    });
    if (!contact || !contact[cfg.optIn]) return 'NO_CONSENT';
    if (contact.phone !== m.recipient) return 'RECIPIENT_CHANGED';
  }
  return null;
}

async function processMessage(
  id: string,
  now: Date,
  cache: Map<string, TenantState>,
  flags: Awaited<ReturnType<typeof platformFlags>>,
  summary: OutboundSummary,
) {
  // Claim: only one run can move a due message to SENDING.
  const claimed = await prisma.outboundMessage.updateMany({
    where: { id, ...dueWhere(now) },
    data: { status: 'SENDING', attempts: { increment: 1 }, nextAttemptAt: null },
  });
  if (claimed.count === 0) return;
  const m = await prisma.outboundMessage.findUniqueOrThrow({ where: { id } });
  const log = { messageId: m.id, tenantId: m.tenantId, channel: m.channel, event: m.event };

  const reason = await skipReason(m, cache, flags, now);
  if (reason) {
    await prisma.outboundMessage.update({
      where: { id },
      data: { status: 'SKIPPED', error: reason, nextAttemptAt: null },
    });
    summary.skipped += 1;
    logger.info({ ...log, reason }, 'customer message skipped');
    return;
  }

  const adapter = channelAdapter(m.channel);
  const params = Array.isArray(m.templateParams) ? m.templateParams.map(String) : [];
  try {
    const result = await adapter.send({
      to: m.recipient,
      body: m.body,
      template: m.templateName ? { name: m.templateName, language: m.locale, params } : null,
    });
    await prisma.outboundMessage.update({
      where: { id },
      data: {
        status: 'SENT',
        sentAt: new Date(),
        provider: adapter.provider,
        providerMessageId: result.providerMessageId?.slice(0, 120) ?? null,
        error: null,
      },
    });
    summary.sent += 1;
    logger.info(
      { ...log, to: maskPhone(m.recipient), provider: adapter.provider },
      'customer message sent',
    );
  } catch (err) {
    const sendError =
      err instanceof ChannelSendError
        ? err
        : new ChannelSendError('Unexpected error while sending', true, 'UNEXPECTED');
    if (!(err instanceof ChannelSendError)) logger.error({ ...log, err }, 'customer message error');
    const retry = sendError.retryable && m.attempts < MAX_ATTEMPTS;
    await prisma.outboundMessage.update({
      where: { id },
      data: {
        status: 'FAILED',
        provider: adapter.provider,
        error: sendError.message.slice(0, 500),
        nextAttemptAt: retry ? new Date(now.getTime() + backoffMs(m.attempts)) : null,
      },
    });
    if (retry) summary.retrying += 1;
    else summary.failed += 1;
    logger.warn(
      {
        ...log,
        to: maskPhone(m.recipient),
        provider: adapter.provider,
        providerCode: sendError.providerCode,
        attempts: m.attempts,
        retry,
      },
      'customer message failed',
    );
  }
}

/** Erases message text after the retention period (metadata stays). Returns rows changed. */
export async function purgeMessageBodies(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 24 * 3600_000);
  return prisma.$executeRaw`
    UPDATE "OutboundMessage"
       SET "body" = '',
           "templateParams" = NULL,
           "recipient" = CASE WHEN length("recipient") > 8
             THEN left("recipient", 5) || repeat('*', length("recipient") - 8) || right("recipient", 3)
             ELSE "recipient" END,
           "updatedAt" = now()
     WHERE "createdAt" < ${cutoff}
       AND "status" IN ('SENT', 'FAILED', 'SKIPPED')
       AND ("body" <> '' OR "templateParams" IS NOT NULL)`;
}

let lastPurgeDay = '';

/** One run of the sender. Safe to run repeatedly and concurrently. */
export async function runOutboundMessages(
  now = new Date(),
  options: OutboundRunOptions = {},
): Promise<OutboundSummary> {
  const summary: OutboundSummary = {
    requeued: 0,
    expired: 0,
    sent: 0,
    failed: 0,
    retrying: 0,
    skipped: 0,
    purged: 0,
  };
  const scope: Prisma.OutboundMessageWhereInput = options.tenantIds
    ? { tenantId: { in: options.tenantIds } }
    : {};

  // 1. Messages a crashed run left in SENDING.
  const stale = new Date(now.getTime() - STALE_SENDING_MS);
  summary.requeued = (
    await prisma.outboundMessage.updateMany({
      where: {
        ...scope,
        status: 'SENDING',
        updatedAt: { lt: stale },
        attempts: { lt: MAX_ATTEMPTS },
      },
      data: { status: 'QUEUED', nextAttemptAt: now },
    })
  ).count;
  await prisma.outboundMessage.updateMany({
    where: { ...scope, status: 'SENDING', updatedAt: { lt: stale } },
    data: { status: 'FAILED', error: SKIP.INTERRUPTED, nextAttemptAt: null },
  });

  // 2. Messages that waited too long.
  summary.expired = (
    await prisma.outboundMessage.updateMany({
      where: {
        ...scope,
        createdAt: { lt: new Date(now.getTime() - EXPIRE_AFTER_MS) },
        OR: [{ status: 'QUEUED' }, { status: 'FAILED', nextAttemptAt: { not: null } }],
      },
      data: { status: 'SKIPPED', error: SKIP.EXPIRED, nextAttemptAt: null },
    })
  ).count;

  // 3–4. Due messages, oldest first.
  const due = await prisma.outboundMessage.findMany({
    where: { ...scope, ...dueWhere(now) },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? BATCH,
  });
  if (due.length) {
    const flags = await platformFlags();
    const cache = new Map<string, TenantState>();
    for (const { id } of due) {
      try {
        await processMessage(id, now, cache, flags, summary);
      } catch (err) {
        // One bad row must not stop the others; it stays SENDING and is re-queued later.
        logger.error({ err, messageId: id }, 'customer message processing failed');
      }
    }
  }

  // 5. Retention.
  const day = now.toISOString().slice(0, 10);
  const purge = options.purge ?? (!options.tenantIds && day !== lastPurgeDay);
  if (purge) {
    summary.purged = await purgeMessageBodies(now);
    lastPurgeDay = day;
  }
  return summary;
}

/** Starts the once-a-minute sender; returns a function that stops it. */
export function startOutboundMessages(): () => void {
  return scheduleJob(
    'outbound-messages',
    60_000,
    async () => {
      const s = await runOutboundMessages();
      if (s.sent || s.failed || s.retrying || s.skipped || s.requeued || s.expired || s.purged) {
        logger.info(s, 'outbound messages processed');
      }
      return { ...s };
    },
    45_000,
  );
}
