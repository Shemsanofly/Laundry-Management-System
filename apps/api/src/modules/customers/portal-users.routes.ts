import {
  portalUserCreateSchema,
  portalUserDto,
  portalUserPasswordSchema,
  portalUserUpdateSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as portalUsers from './portal-users.service.js';

const userParams = z.object({ id: z.string().min(1).max(40), userId: z.string().min(1).max(40) });

/** Customer-portal accounts of a customer (mounted under /customers). */
export const customerPortalUsersRouter = new ApiRouter('/customers', 'Customers')
  .route({
    method: 'get',
    path: '/:id/portal-users',
    summary: "List a customer's portal accounts",
    permission: ['customers.view', 'users.view'],
    params: idParams,
    response: z.array(portalUserDto),
    handler: ({ auth, params }) => portalUsers.listPortalUsers(auth, params.id),
  })
  .route({
    method: 'post',
    feature: 'customerPortal',
    path: '/:id/portal-users',
    summary: 'Give a person at the customer access to the portal',
    permission: ['customers.view', 'users.create'],
    params: idParams,
    body: portalUserCreateSchema,
    response: portalUserDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      portalUsers.createPortalUser(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    feature: 'customerPortal',
    path: '/:id/portal-users/:userId',
    summary: 'Change, disable or re-enable a portal account',
    permission: ['customers.view', 'users.edit'],
    params: userParams,
    body: portalUserUpdateSchema,
    response: portalUserDto,
    handler: ({ req, auth, params, body }) =>
      portalUsers.updatePortalUser(auth, params.id, params.userId, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    feature: 'customerPortal',
    path: '/:id/portal-users/:userId/reset-password',
    summary: 'Set a new password for a portal account (signs it out everywhere)',
    permission: ['customers.view', 'users.edit'],
    params: userParams,
    body: portalUserPasswordSchema,
    handler: async ({ req, auth, params, body }) => {
      await portalUsers.resetPortalUserPassword(
        auth,
        params.id,
        params.userId,
        body.password,
        requestMeta(req),
      );
    },
  });
