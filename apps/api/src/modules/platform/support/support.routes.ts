import {
  platformSupportMessageSchema,
  platformSupportUpdateSchema,
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
} from '@linenflow/shared';
import { z } from 'zod';
import { paginationQuery, searchQuery } from '../../../lib/pagination.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { prisma } from '../../../lib/prisma.js';
import { requestMeta } from '../../../lib/request-meta.js';
import * as support from '../../support/support.service.js';
import { operatorAudit, platformIdParams } from '../common.js';

export const platformSupportRouter = new PlatformRouter('/support', 'Support requests')
  .route({
    method: 'get',
    path: '/',
    summary: 'Support requests from every workspace',
    permission: 'support.view',
    query: z
      .object({
        status: z.enum([...SUPPORT_TICKET_STATUSES, 'open']).optional(),
        priority: z.enum(SUPPORT_PRIORITIES).optional(),
        category: z.enum(SUPPORT_CATEGORIES).optional(),
        /** An operator id, or `none` for unassigned requests. */
        assignedToId: z.string().min(1).max(40).optional(),
        tenantId: z.string().min(1).max(40).optional(),
        search: searchQuery,
      })
      .extend(paginationQuery),
    handler: ({ query }) => support.listPlatformTickets(query),
  })
  .route({
    method: 'get',
    path: '/assignees',
    summary: 'Operators a request can be assigned to',
    permission: 'support.view',
    handler: () => support.supportAssignees(),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'A support request with its conversation, including internal notes',
    permission: 'support.view',
    params: platformIdParams,
    // Support conversations hold the workspace's own words and internal notes: reads are audited.
    handler: async ({ req, operator, params }) => {
      const ticket = await support.getPlatformTicket(params.id);
      await operatorAudit(prisma, operator, requestMeta(req), 'platform.support.viewed', {
        tenantId: ticket.tenant.id,
        entityType: 'support_ticket',
        entityId: params.id,
      });
      return ticket;
    },
  })
  .route({
    method: 'post',
    path: '/:id/messages',
    summary: 'Reply to the workspace, or add an internal note (never shown to the workspace)',
    permission: 'support.reply',
    params: platformIdParams,
    body: platformSupportMessageSchema,
    status: 201,
    handler: ({ req, operator, params, body }) =>
      support.operatorMessage(operator, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Change status, priority or assignee (RESOLVED and CLOSED set resolvedAt)',
    permission: 'support.reply',
    params: platformIdParams,
    body: platformSupportUpdateSchema,
    handler: ({ req, operator, params, body }) =>
      support.updatePlatformTicket(operator, params.id, body, requestMeta(req)),
  });
