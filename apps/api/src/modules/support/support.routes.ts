import {
  SUPPORT_TICKET_STATUSES,
  supportMessageSchema,
  supportTicketCreateSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { paginationQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as support from './support.service.js';

/**
 * Support requests to LinenFlow, for any staff user. No permission or plan feature is required and
 * the routes work while the subscription is inactive, so a workspace can always ask for help.
 */
export const supportRouter = new ApiRouter('/support', 'Support requests')
  .route({
    method: 'get',
    path: '/',
    summary: 'Support requests: your own, or all of the workspace with settings.edit',
    allowWhenInactive: true,
    query: z
      .object({ status: z.enum([...SUPPORT_TICKET_STATUSES, 'open']).optional() })
      .extend(paginationQuery),
    handler: ({ auth, query }) => support.listWorkspaceTickets(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Open a support request',
    allowWhenInactive: true,
    body: supportTicketCreateSchema,
    status: 201,
    handler: ({ req, auth, body }) => support.createWorkspaceTicket(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'A support request with its conversation',
    allowWhenInactive: true,
    params: idParams,
    handler: ({ auth, params }) => support.getWorkspaceTicket(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/:id/messages',
    summary: 'Reply to a support request (reopens a resolved one)',
    allowWhenInactive: true,
    params: idParams,
    body: supportMessageSchema,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      support.replyAsWorkspace(auth, params.id, body.body, requestMeta(req)),
  });
