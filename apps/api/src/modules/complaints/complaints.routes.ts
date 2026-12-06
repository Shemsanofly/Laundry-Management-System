import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  complaintCreateSchema,
  complaintDetailDto,
  complaintMessageSchema,
  complaintResolveSchema,
  complaintSummaryDto,
  complaintUpdateSchema,
  complaintVersionSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as complaints from './complaints.service.js';

export const complaintsRouter = new ApiRouter('/complaints', 'Complaints')
  .route({
    method: 'get',
    path: '/',
    summary: 'List customer complaints',
    permission: 'complaints.view',
    query: z
      .object({
        search: searchQuery,
        status: z.enum([...COMPLAINT_STATUSES, 'open']).optional(),
        customerId: z.string().min(1).max(40).optional(),
        category: z.enum(COMPLAINT_CATEGORIES).optional(),
        assignedToId: z.string().min(1).max(40).optional(),
      })
      .extend(paginationQuery),
    response: paginatedSchema(complaintSummaryDto),
    handler: ({ auth, query }) => complaints.listComplaints(auth, query),
  })
  .route({
    method: 'get',
    path: '/assignees',
    summary: 'Staff members a complaint can be assigned to',
    permission: 'complaints.view',
    response: z.object({ data: z.array(z.object({ id: z.string(), name: z.string() })) }),
    handler: ({ auth }) => complaints.listAssignees(auth),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Record a complaint on behalf of a customer',
    permission: 'complaints.create',
    body: complaintCreateSchema,
    response: complaintDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => complaints.createComplaint(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'A complaint with its full conversation, including internal notes',
    permission: 'complaints.view',
    params: idParams,
    response: complaintDetailDto,
    handler: ({ auth, params }) => complaints.getComplaint(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Change status, priority or assignee',
    permission: 'complaints.edit',
    params: idParams,
    body: complaintUpdateSchema,
    response: complaintDetailDto,
    handler: ({ req, auth, params, body }) =>
      complaints.updateComplaint(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/messages',
    summary: 'Reply to the customer, or add an internal note',
    permission: 'complaints.edit',
    params: idParams,
    body: complaintMessageSchema,
    response: complaintDetailDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      complaints.addStaffMessage(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/resolve',
    summary: 'Resolve a complaint',
    permission: 'complaints.approve',
    params: idParams,
    body: complaintResolveSchema,
    response: complaintDetailDto,
    handler: ({ req, auth, params, body }) =>
      complaints.resolveComplaint(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/close',
    summary: 'Close a resolved complaint',
    permission: 'complaints.approve',
    params: idParams,
    body: complaintVersionSchema,
    response: complaintDetailDto,
    handler: ({ req, auth, params, body }) =>
      complaints.closeComplaint(auth, params.id, body.version, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/reopen',
    summary: 'Reopen a resolved or closed complaint',
    permission: 'complaints.approve',
    params: idParams,
    body: complaintVersionSchema,
    response: complaintDetailDto,
    handler: ({ req, auth, params, body }) =>
      complaints.reopenComplaint(auth, params.id, body.version, requestMeta(req)),
  });
