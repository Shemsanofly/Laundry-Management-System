import { adminResetPasswordSchema, userCreateSchema, userUpdateSchema } from '@linenflow/shared';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import { listUsersQuery, userDto, userListResponse } from './users.schemas.js';
import * as users from './users.service.js';

export const usersRouter = new ApiRouter('/users', 'Users')
  .route({
    method: 'get',
    path: '/',
    summary: 'List users',
    permission: 'users.view',
    query: listUsersQuery,
    response: userListResponse,
    handler: ({ auth, query }) => users.listUsers(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a user',
    description:
      'Subject to the plan user limit. Non-owners cannot assign roles with permissions they lack.',
    permission: 'users.create',
    body: userCreateSchema,
    response: userDto,
    status: 201,
    handler: ({ req, auth, body }) => users.createUser(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a user',
    permission: 'users.view',
    params: idParams,
    response: userDto,
    handler: ({ auth, params }) => users.getUser(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a user (profile, role, branches, status)',
    permission: 'users.edit',
    params: idParams,
    body: userUpdateSchema,
    response: userDto,
    handler: ({ req, auth, params, body }) =>
      users.updateUser(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a user (soft delete; history is kept)',
    permission: 'users.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await users.deleteUser(auth, params.id, requestMeta(req));
    },
  })
  .route({
    method: 'post',
    path: '/:id/reset-password',
    summary: 'Set a new password for a user and sign them out everywhere',
    permission: 'users.edit',
    params: idParams,
    body: adminResetPasswordSchema,
    handler: async ({ req, auth, params, body }) => {
      await users.adminResetPassword(auth, params.id, body.password, requestMeta(req));
    },
  })
  .route({
    method: 'post',
    path: '/:id/unlock',
    summary: 'Unlock a user locked out by failed sign-in attempts',
    permission: 'users.edit',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await users.unlockUser(auth, params.id, requestMeta(req));
    },
  });
