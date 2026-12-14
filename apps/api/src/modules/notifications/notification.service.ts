import type { Prisma } from '@prisma/client';
import type { NotificationParams } from '@linenflow/shared';
import { emailSender } from '../../integrations/email/email.js';
import type { ChannelAdapter } from '../../integrations/messaging/channel.js';
import { channelAdapter } from '../../integrations/messaging/registry.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { realtime } from '../../realtime/realtime.js';

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'critical';

export interface NotificationInput {
  tenantId: string;
  userIds: string[];
  type: string;
  title: string;
  body?: string;
  link?: string;
  severity?: NotificationSeverity;
  /**
   * Values for the localized text (`notificationTypes.<type>.title|body` in the web app's
   * locales). Stored in `data.params`.
   */
  params?: NotificationParams;
  /** Extra machine-readable context (ids). Must be an object when `params` is given. */
  data?: Prisma.InputJsonValue;
}

/**
 * Delivery channels. In-app is always on; external channels report themselves as disabled until
 * credentials are configured — they never pretend to deliver.
 */
export interface NotificationChannel {
  readonly name: 'in_app' | 'email' | 'sms' | 'whatsapp';
  readonly enabled: boolean;
  readonly disabledReason?: string;
}

export function notificationChannels(): NotificationChannel[] {
  const email = emailSender();
  return [
    { name: 'in_app', enabled: true },
    {
      name: 'email',
      enabled: email.enabled,
      ...(email.enabled ? {} : { disabledReason: 'SMTP is not configured' }),
    },
    adapterChannel('sms', channelAdapter('SMS')),
    adapterChannel('whatsapp', channelAdapter('WHATSAPP')),
  ];
}

/** SMS / WhatsApp: enabled only when the server has the provider's credentials. */
function adapterChannel(name: 'sms' | 'whatsapp', adapter: ChannelAdapter): NotificationChannel {
  return adapter.configured
    ? { name, enabled: true }
    : {
        name,
        enabled: false,
        disabledReason:
          name === 'sms' ? 'No SMS provider configured' : 'WhatsApp Business API is not configured',
      };
}

/**
 * Creates in-app notifications and pushes them in real time. Call after the business
 * transaction has committed: notifications are a side effect and must not roll back a change.
 */
export async function notifyUsers(input: NotificationInput): Promise<void> {
  const userIds = [...new Set(input.userIds)];
  if (!userIds.length) return;
  try {
    const created = await prisma.notification.createManyAndReturn({
      data: userIds.map((userId) => ({
        tenantId: input.tenantId,
        userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        link: input.link ?? null,
        severity: input.severity ?? 'info',
        data: notificationData(input),
      })),
    });
    for (const n of created) realtime.toUser(n.userId, 'notification:new', toNotificationDto(n));
  } catch (err) {
    logger.error({ err, type: input.type }, 'failed to create notifications');
  }
}

function notificationData(input: NotificationInput): Prisma.InputJsonValue | undefined {
  if (!input.params) return input.data;
  const base =
    input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? input.data : {};
  return { ...base, params: input.params };
}

/** Reads `data.params`, keeping only string and number values. */
export function notificationParams(data: unknown): NotificationParams {
  const raw =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>).params
      : undefined;
  const out: NotificationParams = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number') out[k] = v;
    }
  }
  return out;
}

export function toNotificationDto(n: {
  id: string;
  type: string;
  severity: string;
  title: string;
  body: string | null;
  link: string | null;
  data?: unknown;
  readAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: n.id,
    type: n.type,
    severity: n.severity,
    title: n.title,
    body: n.body,
    link: n.link,
    params: notificationParams(n.data),
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}
