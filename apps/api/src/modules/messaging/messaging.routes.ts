import {
  integrationStatusDto,
  messagingSettingsDto,
  messagingSettingsUpdateSchema,
  outboundMessageDto,
  outboundMessageListQuery,
} from '@linenflow/shared';
import { z } from 'zod';
import { integrationStatuses } from '../../integrations/status.js';
import { ApiRouter } from '../../lib/api-router.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as messaging from './messaging.service.js';

export const messagingRouter = new ApiRouter('/messaging', 'Customer messaging')
  .route({
    method: 'get',
    path: '/settings',
    summary: 'SMS and WhatsApp customer messages: channels, their availability and events',
    permission: 'settings.view',
    response: messagingSettingsDto,
    handler: ({ auth }) => messaging.getSettings(auth),
  })
  .route({
    method: 'patch',
    path: '/settings',
    summary: 'Switch customer message channels on or off and choose the events',
    description:
      'Switching a channel on needs its plan feature (402 FEATURE_NOT_IN_PLAN), the platform flag ' +
      '(409 CHANNEL_SWITCHED_OFF) and a configured provider (409 CHANNEL_NOT_CONFIGURED).',
    permission: 'settings.edit',
    body: messagingSettingsUpdateSchema,
    response: messagingSettingsDto,
    handler: ({ req, auth, body }) => messaging.updateSettings(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/messages',
    summary: 'Log of messages sent (or queued, failed, skipped) to customer contacts',
    permission: 'settings.view',
    query: outboundMessageListQuery.extend(paginationQuery),
    response: paginatedSchema(outboundMessageDto),
    handler: ({ auth, query }) => messaging.listMessages(auth, query),
  })
  .route({
    method: 'get',
    path: '/messages/:id',
    summary: 'One customer message with its text or template and last error',
    permission: 'settings.view',
    params: idParams,
    response: outboundMessageDto,
    handler: ({ auth, params }) => messaging.getMessage(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/messages/:id/retry',
    summary: 'Send a failed message again',
    permission: 'settings.edit',
    params: idParams,
    response: outboundMessageDto,
    handler: ({ req, auth, params }) => messaging.retryMessage(auth, params.id, requestMeta(req)),
  });

export const integrationsRouter = new ApiRouter('/tenant/integrations', 'Workspace').route({
  method: 'get',
  path: '/',
  summary: 'External integrations: configured on the server, switched on, in the plan, allowed',
  permission: 'settings.view',
  response: z.object({ data: z.array(integrationStatusDto) }),
  handler: async ({ auth }) => ({ data: await integrationStatuses(auth.tenantId) }),
});
