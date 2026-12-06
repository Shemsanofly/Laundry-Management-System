import {
  COLLECTION_REQUEST_STATUSES,
  collectionRequestDeclineSchema,
  collectionRequestDto,
  collectionRequestScheduleSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as requests from './requests.service.js';

export const collectionRequestsRouter = new ApiRouter('/collection-requests', 'Collection requests')
  .route({
    method: 'get',
    path: '/',
    summary: 'List collection requests from customers',
    permission: 'orders.view',
    query: z
      .object({
        status: z.enum(COLLECTION_REQUEST_STATUSES).optional(),
        customerId: z.string().min(1).max(40).optional(),
        search: searchQuery,
      })
      .extend(paginationQuery),
    response: paginatedSchema(collectionRequestDto),
    handler: ({ auth, query }) => requests.listRequests(auth, query),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'A collection request',
    permission: 'orders.view',
    params: idParams,
    response: collectionRequestDto,
    handler: ({ auth, params }) => requests.getRequest(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/:id/schedule',
    summary: 'Schedule a request: creates its collection order in the same transaction',
    permission: 'orders.create',
    params: idParams,
    body: collectionRequestScheduleSchema,
    response: collectionRequestDto,
    handler: ({ req, auth, params, body }) =>
      requests.scheduleRequest(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/decline',
    summary: 'Decline a request with a reason the customer sees',
    permission: 'orders.create',
    params: idParams,
    body: collectionRequestDeclineSchema,
    response: collectionRequestDto,
    handler: ({ req, auth, params, body }) =>
      requests.declineRequest(auth, params.id, body, requestMeta(req)),
  });
