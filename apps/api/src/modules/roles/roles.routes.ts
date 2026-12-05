import { roleCreateSchema, roleUpdateSchema } from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as roles from './roles.service.js';

const roleDto = z.object({
  id: z.string(),
  key: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  audience: z.enum(['STAFF', 'CUSTOMER']),
  isSystem: z.boolean(),
  isProtected: z.boolean(),
  permissions: z.array(z.string()),
  userCount: z.number().int(),
  updatedAt: z.string(),
});

export const rolesRouter = new ApiRouter('/roles', 'Roles & permissions')
  .route({
    method: 'get',
    path: '/permissions',
    summary: 'Permission catalog (resources and actions)',
    anyPermission: ['roles.view', 'users.view'],
    response: z.object({
      data: z.array(
        z.object({ resource: z.string(), module: z.string(), actions: z.array(z.string()) }),
      ),
    }),
    handler: async () => roles.permissionCatalog(),
  })
  .route({
    method: 'get',
    path: '/',
    summary: 'List roles',
    anyPermission: ['roles.view', 'users.view'],
    response: z.object({ data: z.array(roleDto) }),
    handler: ({ auth }) => roles.listRoles(auth),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a custom role',
    permission: 'roles.create',
    body: roleCreateSchema,
    response: roleDto,
    status: 201,
    handler: ({ req, auth, body }) => roles.createRole(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a role',
    permission: 'roles.view',
    params: idParams,
    response: roleDto,
    handler: ({ auth, params }) => roles.getRole(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a role (name, description, permissions)',
    permission: 'roles.edit',
    params: idParams,
    body: roleUpdateSchema,
    response: roleDto,
    handler: ({ req, auth, params, body }) =>
      roles.updateRole(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a custom role without users',
    permission: 'roles.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await roles.deleteRole(auth, params.id, requestMeta(req));
    },
  });
