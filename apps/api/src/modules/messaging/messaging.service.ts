/**
 * Customer messages by SMS and WhatsApp: who may receive what, queueing (OutboundMessage rows),
 * the workspace's messaging settings and the message log. Sending happens in the outbound job
 * (./outbound.job.ts), never in the request that caused the message.
 *
 * A message is queued only when ALL of these hold:
 *  1. the workspace switched the channel on (TenantSettings.smsEnabled / whatsappEnabled) and the
 *     event is one of its customerMessageEvents (null = every event);
 *  2. the workspace's plan includes the channel (smsMessages / whatsappMessages) and its
 *     subscription is not inactive;
 *  3. the platform flag for the channel is on (outboundSms / outboundWhatsapp);
 *  4. the contact has a phone number and opted in to the channel (smsOptIn / whatsappOptIn);
 *  5. the server has the provider configured (the channel adapter reports `configured`).
 */
import {
  CUSTOMER_MESSAGE_CHANNELS,
  CUSTOMER_MESSAGE_EVENTS,
  MESSAGE_LOCALES,
  maskPhone,
  type ChannelUnavailableReason,
  type CustomerMessageChannel,
  type CustomerMessageEvent,
  type FeatureSet,
  type MessageLocale,
  type MessagingSettingsDto,
  type OutboundMessageDto,
  type PlatformFlag,
  type TenantFeature,
} from '@linenflow/shared';
import type { OutboundMessage, Prisma, TenantSettings } from '@prisma/client';
import { channelAdapter } from '../../integrations/messaging/registry.js';
import { auditByUser } from '../../lib/audit.js';
import { loadEntitlements, featureNotInPlan } from '../../lib/entitlements.js';
import { conflict, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { platformFlags } from '../../lib/platform-flags.js';
import { prisma } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  displayAmount,
  displayDate,
  renderSms,
  whatsappTemplate,
  type MessageValues,
} from './templates.js';

export const CHANNEL_CONFIG: Record<
  CustomerMessageChannel,
  {
    feature: TenantFeature;
    flag: PlatformFlag;
    setting: 'smsEnabled' | 'whatsappEnabled';
    optIn: 'smsOptIn' | 'whatsappOptIn';
  }
> = {
  SMS: {
    feature: 'smsMessages',
    flag: 'outboundSms',
    setting: 'smsEnabled',
    optIn: 'smsOptIn',
  },
  WHATSAPP: {
    feature: 'whatsappMessages',
    flag: 'outboundWhatsapp',
    setting: 'whatsappEnabled',
    optIn: 'whatsappOptIn',
  },
};

/** Workspaces in these states can send messages. */
const LIVE_TENANT_STATUSES = new Set(['TRIAL', 'ACTIVE']);
/** Contacts messaged per event, at most (a customer rarely has more opted-in numbers). */
const MAX_CONTACTS = 10;

/** Events the workspace enabled; a missing list means every event. */
export function enabledEvents(settings: Pick<TenantSettings, 'customerMessageEvents'> | null) {
  const raw = settings?.customerMessageEvents;
  if (!Array.isArray(raw)) return [...CUSTOMER_MESSAGE_EVENTS];
  return CUSTOMER_MESSAGE_EVENTS.filter((e) => raw.includes(e));
}

export function isCustomerMessageEvent(value: string): value is CustomerMessageEvent {
  return (CUSTOMER_MESSAGE_EVENTS as readonly string[]).includes(value);
}

function messageLocale(contactLocale: string | null, workspaceLocale: string | undefined) {
  const ok = (l: string | null | undefined): l is MessageLocale =>
    Boolean(l) && (MESSAGE_LOCALES as readonly string[]).includes(l!);
  if (ok(contactLocale)) return contactLocale;
  if (ok(workspaceLocale)) return workspaceLocale;
  return 'en';
}

/**
 * Why a channel cannot send for a workspace right now (plan, platform, provider), or null.
 * The workspace's own switch is checked separately.
 */
export function channelUnavailable(
  channel: CustomerMessageChannel,
  features: FeatureSet,
  flags: Record<PlatformFlag, boolean>,
): ChannelUnavailableReason | null {
  const cfg = CHANNEL_CONFIG[channel];
  if (!features[cfg.feature]) return 'NOT_IN_PLAN';
  if (!flags[cfg.flag]) return 'PLATFORM_OFF';
  if (!channelAdapter(channel).configured) return 'NOT_CONFIGURED';
  return null;
}

// ── Queueing ───────────────────────────────────────────────────────────────

export interface CustomerMessageInput {
  tenantId: string;
  event: CustomerMessageEvent;
  customerId: string;
  entityType: 'order' | 'invoice';
  entityId: string;
  values: Omit<MessageValues, 'laundry'>;
  /** Distinguishes intended repeats of one event on one entity (e.g. each overdue period). */
  occurrence?: string;
  /** `billing`: only contacts that receive invoices, or the primary contact. Default: all. */
  audience?: 'all' | 'billing';
}

/**
 * Queues the messages for one business event. Never throws and does nothing when the workspace
 * has no channel switched on; call it after the business change has committed. Returns how many
 * messages were queued (repeats of an event already queued are ignored).
 */
export async function enqueueCustomerMessage(input: CustomerMessageInput): Promise<number> {
  try {
    return await enqueue(input);
  } catch (err) {
    logger.error(
      { err, tenantId: input.tenantId, event: input.event, entityId: input.entityId },
      'failed to queue customer messages',
    );
    return 0;
  }
}

async function enqueue(input: CustomerMessageInput): Promise<number> {
  const { tenantId, event } = input;
  const settings = await prisma.tenantSettings.findUnique({ where: { tenantId } });
  if (!settings || (!settings.smsEnabled && !settings.whatsappEnabled)) return 0;
  if (!enabledEvents(settings).includes(event)) return 0;

  const [ent, flags, tenant] = await Promise.all([
    loadEntitlements(tenantId),
    platformFlags(),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, status: true } }),
  ]);
  if (!tenant || !LIVE_TENANT_STATUSES.has(tenant.status) || ent.access === 'inactive') return 0;
  const channels = CUSTOMER_MESSAGE_CHANNELS.filter(
    (c) => settings[CHANNEL_CONFIG[c].setting] && !channelUnavailable(c, ent.features, flags),
  );
  if (!channels.length) return 0;

  const contacts = await prisma.customerContact.findMany({
    where: {
      tenantId,
      customerId: input.customerId,
      phone: { not: null },
      AND: [
        { OR: channels.map((c) => ({ [CHANNEL_CONFIG[c].optIn]: true })) },
        ...(input.audience === 'billing'
          ? [{ OR: [{ receivesInvoices: true }, { isPrimary: true }] }]
          : []),
      ],
    },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    take: MAX_CONTACTS,
  });
  if (!contacts.length) return 0;

  const values: MessageValues = { ...input.values, laundry: tenant.name };
  const seen = new Set<string>();
  const rows: Prisma.OutboundMessageCreateManyInput[] = [];
  for (const contact of contacts) {
    const locale = messageLocale(contact.locale, settings.locale);
    for (const channel of channels) {
      if (!contact[CHANNEL_CONFIG[channel].optIn] || !contact.phone) continue;
      // Two contacts sharing one number get one message.
      if (seen.has(`${channel}:${contact.phone}`)) continue;
      seen.add(`${channel}:${contact.phone}`);
      const body = renderSms(event, locale, values);
      const template = channel === 'WHATSAPP' ? whatsappTemplate(event, locale, values) : null;
      rows.push({
        tenantId,
        channel,
        provider: channelAdapter(channel).provider,
        recipient: contact.phone,
        customerId: input.customerId,
        contactId: contact.id,
        event,
        locale,
        body,
        templateName: template?.name ?? null,
        templateParams: template ? template.params : undefined,
        status: 'QUEUED',
        entityType: input.entityType,
        entityId: input.entityId,
        dedupeKey: [event, input.entityId, input.occurrence ?? '', contact.id, channel]
          .join(':')
          .slice(0, 160),
      });
    }
  }
  if (!rows.length) return 0;
  const { count } = await prisma.outboundMessage.createMany({ data: rows, skipDuplicates: true });
  return count;
}

const ORDER_STATUS_EVENTS: Partial<Record<string, CustomerMessageEvent>> = {
  SCHEDULED_COLLECTION: 'collection.scheduled',
  RECEIVED: 'order.received',
  READY_FOR_DELIVERY: 'order.ready',
  OUT_FOR_DELIVERY: 'order.out_for_delivery',
  DELIVERED: 'order.delivered',
};

/** An order reached a status: queue the customer message for it, if there is one. */
export async function enqueueOrderStatusMessage(
  tenantId: string,
  orderId: string,
  status: string,
): Promise<number> {
  const event = ORDER_STATUS_EVENTS[status];
  if (!event) return 0;
  try {
    const order = await prisma.laundryOrder.findFirst({
      where: { id: orderId, tenantId },
      select: { customerId: true, orderNumber: true, collectionDate: true },
    });
    if (!order) return 0;
    return await enqueueCustomerMessage({
      tenantId,
      event,
      customerId: order.customerId,
      entityType: 'order',
      entityId: orderId,
      values: { order: order.orderNumber, date: displayDate(order.collectionDate) },
    });
  } catch (err) {
    logger.error({ err, tenantId, orderId }, 'failed to queue order message');
    return 0;
  }
}

/** An invoice was issued, or is overdue (`occurrence` = the reminder period). */
export async function enqueueInvoiceMessage(
  tenantId: string,
  invoiceId: string,
  event: 'invoice.issued' | 'invoice.overdue',
  occurrence?: string,
): Promise<number> {
  try {
    const inv = await prisma.invoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        customerId: true,
        invoiceNumber: true,
        currency: true,
        total: true,
        amountPaid: true,
        amountCredited: true,
        dueDate: true,
      },
    });
    if (!inv?.invoiceNumber) return 0;
    return await enqueueCustomerMessage({
      tenantId,
      event,
      customerId: inv.customerId,
      entityType: 'invoice',
      entityId: invoiceId,
      occurrence,
      audience: 'billing',
      values: {
        invoice: inv.invoiceNumber,
        amount: displayAmount(
          inv.currency,
          event === 'invoice.overdue'
            ? inv.total.minus(inv.amountPaid).minus(inv.amountCredited)
            : inv.total,
        ),
        date: displayDate(inv.dueDate),
      },
    });
  } catch (err) {
    logger.error({ err, tenantId, invoiceId }, 'failed to queue invoice message');
    return 0;
  }
}

// ── Settings ───────────────────────────────────────────────────────────────

async function plansWithFeature(feature: TenantFeature) {
  const plans = await prisma.subscriptionPlan.findMany({
    where: { isActive: true, isPublic: true, features: { path: [feature], equals: true } },
    select: { code: true, name: true },
    orderBy: [{ sortOrder: 'asc' }, { monthlyPrice: 'asc' }],
    take: 5,
  });
  return plans;
}

export async function getSettings(auth: AuthContext): Promise<MessagingSettingsDto> {
  const [settings, flags] = await Promise.all([
    auth.db.tenantSettings.findFirst({ where: {} }),
    platformFlags(),
  ]);
  const channels = await Promise.all(
    CUSTOMER_MESSAGE_CHANNELS.map(async (channel) => {
      const cfg = CHANNEL_CONFIG[channel];
      const adapter = channelAdapter(channel);
      const enabled = settings?.[cfg.setting] ?? false;
      const unavailableReason = channelUnavailable(channel, auth.features, flags);
      return {
        channel,
        enabled,
        active: enabled && !unavailableReason && auth.subscriptionAccess !== 'inactive',
        provider: adapter.provider,
        configured: adapter.configured,
        includedInPlan: auth.features[cfg.feature],
        platformFlagOn: flags[cfg.flag],
        feature: cfg.feature,
        unavailableReason,
        plansWithFeature: auth.features[cfg.feature] ? [] : await plansWithFeature(cfg.feature),
      };
    }),
  );
  return { channels, events: enabledEvents(settings) };
}

export interface SettingsUpdate {
  smsEnabled?: boolean;
  whatsappEnabled?: boolean;
  events?: CustomerMessageEvent[];
}

export async function updateSettings(
  auth: AuthContext,
  input: SettingsUpdate,
  meta: RequestMeta,
): Promise<MessagingSettingsDto> {
  const before = await auth.db.tenantSettings.findFirstOrThrow({ where: {} });
  const flags = await platformFlags();
  for (const channel of CUSTOMER_MESSAGE_CHANNELS) {
    const cfg = CHANNEL_CONFIG[channel];
    // Switching a channel off is always allowed; switching it on needs all of the conditions.
    if (input[cfg.setting] !== true || before[cfg.setting]) continue;
    const reason = channelUnavailable(channel, auth.features, flags);
    if (reason === 'NOT_IN_PLAN') throw featureNotInPlan(cfg.feature);
    if (reason === 'PLATFORM_OFF') {
      throw conflict(
        'This channel is switched off on the platform for now',
        'CHANNEL_SWITCHED_OFF',
      );
    }
    if (reason === 'NOT_CONFIGURED') {
      throw conflict(
        'This channel is not set up on the platform yet, so it cannot be switched on',
        'CHANNEL_NOT_CONFIGURED',
      );
    }
  }
  const data: Prisma.TenantSettingsUpdateInput = {};
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of ['smsEnabled', 'whatsappEnabled'] as const) {
    if (input[key] !== undefined && input[key] !== before[key]) {
      data[key] = input[key];
      changes[key] = { from: before[key], to: input[key] };
    }
  }
  if (input.events) {
    const from = enabledEvents(before);
    const to = CUSTOMER_MESSAGE_EVENTS.filter((e) => input.events!.includes(e));
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      data.customerMessageEvents = to;
      changes.events = { from, to };
    }
  }
  if (Object.keys(changes).length) {
    await auth.db.$transaction(async (tx) => {
      await tx.tenantSettings.update({ where: { tenantId: auth.tenantId }, data });
      await auditByUser(
        tx,
        auth,
        meta,
        'messaging.settings_updated',
        'tenant',
        auth.tenantId,
        changes,
      );
    });
  }
  return getSettings(auth);
}

// ── Message log ────────────────────────────────────────────────────────────

export interface MessageListQuery {
  page: number;
  pageSize: number;
  status?: OutboundMessage['status'];
  channel?: OutboundMessage['channel'];
  event?: string;
  from?: string;
  to?: string;
  recipient?: string;
}

function templateParamsOf(value: Prisma.JsonValue | null): string[] | null {
  return Array.isArray(value) ? value.map((v) => String(v)) : null;
}

async function toDtos(auth: AuthContext, rows: OutboundMessage[]): Promise<OutboundMessageDto[]> {
  const customerIds = [...new Set(rows.map((r) => r.customerId).filter(Boolean))] as string[];
  const contactIds = [...new Set(rows.map((r) => r.contactId).filter(Boolean))] as string[];
  const [customers, contacts] = await Promise.all([
    customerIds.length
      ? auth.db.customer.findMany({
          where: { id: { in: customerIds } },
          select: { id: true, name: true },
        })
      : [],
    contactIds.length
      ? auth.db.customerContact.findMany({
          where: { id: { in: contactIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  return rows.map((m) => ({
    id: m.id,
    channel: m.channel,
    provider: m.provider,
    recipient: maskPhone(m.recipient),
    customer: (m.customerId && customerById.get(m.customerId)) || null,
    contact: (m.contactId && contactById.get(m.contactId)) || null,
    event: m.event,
    locale: m.locale,
    body: m.body,
    templateName: m.templateName,
    templateParams: templateParamsOf(m.templateParams),
    status: m.status,
    error: m.error,
    attempts: m.attempts,
    nextAttemptAt: m.nextAttemptAt?.toISOString() ?? null,
    sentAt: m.sentAt?.toISOString() ?? null,
    providerMessageId: m.providerMessageId,
    entityType: m.entityType,
    entityId: m.entityId,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  }));
}

export async function listMessages(auth: AuthContext, q: MessageListQuery) {
  const where: Prisma.OutboundMessageWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.channel ? { channel: q.channel } : {}),
    ...(q.event ? { event: q.event } : {}),
    ...(q.recipient ? { recipient: { endsWith: q.recipient } } : {}),
    ...(q.from || q.to
      ? {
          createdAt: {
            ...(q.from ? { gte: new Date(q.from) } : {}),
            ...(q.to ? { lte: new Date(q.to) } : {}),
          },
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.outboundMessage.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.outboundMessage.count({ where }),
  ]);
  return paginated(await toDtos(auth, rows), total, q.page, q.pageSize);
}

async function loadMessage(auth: AuthContext, id: string) {
  const m = await auth.db.outboundMessage.findFirst({ where: { id } });
  if (!m) throw notFound('Message');
  return m;
}

export async function getMessage(auth: AuthContext, id: string) {
  return (await toDtos(auth, [await loadMessage(auth, id)]))[0]!;
}

/** Sends a failed message again (with a fresh set of attempts). */
export async function retryMessage(auth: AuthContext, id: string, meta: RequestMeta) {
  const m = await loadMessage(auth, id);
  if (m.status !== 'FAILED') {
    throw conflict('Only failed messages can be sent again', 'MESSAGE_NOT_FAILED');
  }
  if (m.channel !== 'EMAIL') {
    const feature = CHANNEL_CONFIG[m.channel].feature;
    if (!auth.features[feature]) throw featureNotInPlan(feature);
  }
  await auth.db.$transaction(async (tx) => {
    const res = await tx.outboundMessage.updateMany({
      where: { id, status: 'FAILED' },
      data: { status: 'QUEUED', attempts: 0, nextAttemptAt: new Date(), error: null },
    });
    if (res.count === 0) {
      throw conflict('Only failed messages can be sent again', 'MESSAGE_NOT_FAILED');
    }
    await auditByUser(tx, auth, meta, 'messaging.message_retried', 'outbound_message', id, {
      channel: m.channel,
      event: m.event,
      attempts: m.attempts,
    });
  });
  return getMessage(auth, id);
}
