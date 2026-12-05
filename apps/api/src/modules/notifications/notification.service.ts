import type { Prisma } from '@prisma/client';
import { emailSender } from '../../integrations/email/email.js';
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
    { name: 'sms', enabled: false, disabledReason: 'No SMS provider configured' },
    { name: 'whatsapp', enabled: false, disabledReason: 'WhatsApp Business API is not configured' },
  ];
}

/**
 * Creates in-app notifications and pushes them in real time. Call after the business
 * transaction has committed: notifications are a side effect and must not roll back a change.
 */
export async function notifyUsers(input: NotificationInput): Promise<void> {
  const userIds = [...new Set(input.userIds)];
  if (!userIds.length) return;
  try {
    // createManyAndReturn is not available on MySQL; recipients per event are few.
    const created = await prisma.$transaction(
      userIds.map((userId) =>
        prisma.notification.create({
          data: {
            tenantId: input.tenantId,
            userId,
            type: input.type,
            title: input.title,
            body: input.body ?? null,
            link: input.link ?? null,
            severity: input.severity ?? 'info',
            data: input.data,
          },
        }),
      ),
    );
    for (const n of created) realtime.toUser(n.userId, 'notification:new', toNotificationDto(n));
  } catch (err) {
    logger.error({ err, type: input.type }, 'failed to create notifications');
  }
}

export function toNotificationDto(n: {
  id: string;
  type: string;
  severity: string;
  title: string;
  body: string | null;
  link: string | null;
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
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}
