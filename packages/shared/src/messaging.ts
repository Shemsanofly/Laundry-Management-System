/**
 * Customer messaging (Phase 5): SMS and WhatsApp messages to a customer's contacts about their
 * orders and invoices, the outbound message log, and the status of the platform's integrations.
 * Shared by the API and the web app.
 */
import { z } from 'zod';
import { PLATFORM_FLAG_KEYS, TENANT_FEATURES } from './platform.js';

/** Business events that can send a message to a customer's contacts. */
export const CUSTOMER_MESSAGE_EVENTS = [
  'collection.scheduled',
  'order.received',
  'order.ready',
  'order.out_for_delivery',
  'order.delivered',
  'invoice.issued',
  'invoice.overdue',
] as const;
export type CustomerMessageEvent = (typeof CUSTOMER_MESSAGE_EVENTS)[number];

export const MESSAGE_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** Channels a workspace can switch on for customer messages. */
export const CUSTOMER_MESSAGE_CHANNELS = ['SMS', 'WHATSAPP'] as const;
export type CustomerMessageChannel = (typeof CUSTOMER_MESSAGE_CHANNELS)[number];

export const OUTBOUND_MESSAGE_STATUSES = [
  'QUEUED',
  'SENDING',
  'SENT',
  'FAILED',
  'SKIPPED',
] as const;
export type OutboundMessageStatus = (typeof OUTBOUND_MESSAGE_STATUSES)[number];

/** Languages customer messages are written in. */
export const MESSAGE_LOCALES = ['en', 'sw'] as const;
export type MessageLocale = (typeof MESSAGE_LOCALES)[number];

/**
 * Why a channel cannot send for a workspace (first failing condition):
 * - NOT_IN_PLAN: the workspace's plan does not include the channel's feature;
 * - PLATFORM_OFF: the platform operators switched the channel off for everyone;
 * - NOT_CONFIGURED: the provider credentials are not set on the server.
 */
export const CHANNEL_UNAVAILABLE_REASONS = [
  'NOT_IN_PLAN',
  'PLATFORM_OFF',
  'NOT_CONFIGURED',
] as const;
export type ChannelUnavailableReason = (typeof CHANNEL_UNAVAILABLE_REASONS)[number];

// ─── Settings ────────────────────────────────────────────────────────────────

export const messagingSettingsUpdateSchema = z
  .object({
    smsEnabled: z.boolean().optional(),
    whatsappEnabled: z.boolean().optional(),
    events: z
      .array(z.enum(CUSTOMER_MESSAGE_EVENTS))
      .max(CUSTOMER_MESSAGE_EVENTS.length)
      .refine((list) => new Set(list).size === list.length, 'Each event can be listed only once')
      .optional(),
  })
  .strict();
export type MessagingSettingsUpdate = z.input<typeof messagingSettingsUpdateSchema>;

export const messagingChannelDto = z.object({
  channel: z.enum(CUSTOMER_MESSAGE_CHANNELS),
  /** The workspace switched the channel on. */
  enabled: z.boolean(),
  /** Messages are actually sent: enabled and none of the conditions below block it. */
  active: z.boolean(),
  provider: z.string().nullable(),
  configured: z.boolean(),
  includedInPlan: z.boolean(),
  platformFlagOn: z.boolean(),
  feature: z.enum(TENANT_FEATURES),
  unavailableReason: z.enum(CHANNEL_UNAVAILABLE_REASONS).nullable(),
  /** Public plans that include the channel (shown when the current plan does not). */
  plansWithFeature: z.array(z.object({ code: z.string(), name: z.string() })),
});
export type MessagingChannelDto = z.infer<typeof messagingChannelDto>;

export const messagingSettingsDto = z.object({
  channels: z.array(messagingChannelDto),
  /** Events that send a message when a channel is on. */
  events: z.array(z.enum(CUSTOMER_MESSAGE_EVENTS)),
});
export type MessagingSettingsDto = z.infer<typeof messagingSettingsDto>;

// ─── Message log ─────────────────────────────────────────────────────────────

export const outboundMessageListQuery = z.object({
  status: z.enum(OUTBOUND_MESSAGE_STATUSES).optional(),
  channel: z.enum(MESSAGE_CHANNELS).optional(),
  event: z.enum(CUSTOMER_MESSAGE_EVENTS).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  /** Last digits of the recipient's number (2 to 12 digits). */
  recipient: z
    .string()
    .trim()
    .regex(/^\d{2,12}$/, 'Enter 2 to 12 digits of the phone number')
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export const outboundMessageDto = z.object({
  id: z.string(),
  channel: z.enum(MESSAGE_CHANNELS),
  provider: z.string().nullable(),
  /** Masked: country code, first digit and last three digits. */
  recipient: z.string(),
  customer: z.object({ id: z.string(), name: z.string() }).nullable(),
  contact: z.object({ id: z.string(), name: z.string() }).nullable(),
  event: z.string(),
  locale: z.string(),
  /** Empty once the retention period has passed. */
  body: z.string(),
  templateName: z.string().nullable(),
  templateParams: z.array(z.string()).nullable(),
  status: z.enum(OUTBOUND_MESSAGE_STATUSES),
  error: z.string().nullable(),
  attempts: z.number().int(),
  nextAttemptAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  providerMessageId: z.string().nullable(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OutboundMessageDto = z.infer<typeof outboundMessageDto>;

// ─── Integrations ────────────────────────────────────────────────────────────

/** One external integration of the platform as a workspace sees it (GET /tenant/integrations). */
export const integrationStatusDto = z.object({
  /** Stable key, e.g. `email`, `sms`, `whatsapp`. */
  key: z.string(),
  /** Group for display, e.g. `messaging`, `payments`. */
  category: z.string(),
  provider: z.string().nullable(),
  /** The server has valid credentials and configuration for it. */
  configured: z.boolean(),
  /** The workspace has switched it on (always true for integrations without a switch). */
  enabledForWorkspace: z.boolean(),
  includedInPlan: z.boolean(),
  platformFlagOn: z.boolean(),
  feature: z.enum(TENANT_FEATURES).nullable(),
  platformFlag: z.enum(PLATFORM_FLAG_KEYS as [string, ...string[]]).nullable(),
  /** Everything above holds. */
  active: z.boolean(),
});
export type IntegrationStatusDto = z.infer<typeof integrationStatusDto>;

/** Masks a phone number for display and logs: `+255712345678` → `+2557*****678`. */
export function maskPhone(value: string): string {
  const v = value.trim();
  if (v.length <= 6) return '*'.repeat(v.length);
  const head = v.startsWith('+') ? 5 : 4;
  return `${v.slice(0, head)}${'*'.repeat(Math.max(1, v.length - head - 3))}${v.slice(-3)}`;
}
