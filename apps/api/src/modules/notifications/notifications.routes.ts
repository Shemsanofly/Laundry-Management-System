import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { notFound } from '../../lib/errors.js';
import { pageArgs, paginated, paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { idParams } from '../auth/auth.schemas.js';
import { toNotificationDto } from './notification.service.js';

const notificationDto = z.object({
  id: z.string(),
  type: z.string(),
  severity: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  link: z.string().nullable(),
  /** Values for the localized text: `notificationTypes.<type>.title|body`. */
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});

export const notificationsRouter = new ApiRouter('/notifications', 'Notifications')
  .route({
    method: 'get',
    path: '/',
    summary: 'List own notifications',
    audience: 'ANY',
    query: z.object({
      ...paginationQuery,
      unreadOnly: z
        .enum(['true', 'false'])
        .default('false')
        .transform((v) => v === 'true'),
    }),
    response: paginatedSchema(notificationDto).extend({ unreadCount: z.number().int() }),
    handler: async ({ auth, query }) => {
      const where = { userId: auth.userId, ...(query.unreadOnly ? { readAt: null } : {}) };
      const [rows, total, unreadCount] = await Promise.all([
        auth.db.notification.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          ...pageArgs(query.page, query.pageSize),
        }),
        auth.db.notification.count({ where }),
        auth.db.notification.count({ where: { userId: auth.userId, readAt: null } }),
      ]);
      return {
        ...paginated(rows.map(toNotificationDto), total, query.page, query.pageSize),
        unreadCount,
      };
    },
  })
  .route({
    method: 'get',
    path: '/unread-count',
    summary: 'Number of unread notifications',
    audience: 'ANY',
    response: z.object({ count: z.number().int() }),
    handler: async ({ auth }) => ({
      count: await auth.db.notification.count({ where: { userId: auth.userId, readAt: null } }),
    }),
  })
  .route({
    method: 'post',
    allowWhenInactive: true,
    path: '/:id/read',
    summary: 'Mark a notification as read',
    audience: 'ANY',
    params: idParams,
    handler: async ({ auth, params }) => {
      const { count } = await auth.db.notification.updateMany({
        where: { id: params.id, userId: auth.userId },
        data: { readAt: new Date() },
      });
      if (!count) throw notFound('Notification');
    },
  })
  .route({
    method: 'post',
    allowWhenInactive: true,
    path: '/read-all',
    summary: 'Mark all notifications as read',
    audience: 'ANY',
    response: z.object({ updated: z.number().int() }),
    handler: async ({ auth }) => {
      const { count } = await auth.db.notification.updateMany({
        where: { userId: auth.userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { updated: count };
    },
  });
