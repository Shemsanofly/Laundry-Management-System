import { branchCreateSchema, branchUpdateSchema } from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as branches from './branches.service.js';

const branchDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  isActive: z.boolean(),
  dailyTargetKg: z.string().nullable(),
  userCount: z.number().int(),
  createdAt: z.string(),
});

export const branchesRouter = new ApiRouter('/branches', 'Branches')
  .route({
    method: 'get',
    path: '/',
    summary: 'List branches visible to the current user',
    query: z.object({
      includeInactive: z
        .enum(['true', 'false'])
        .default('true')
        .transform((v) => v === 'true'),
    }),
    response: z.object({ data: z.array(branchDto) }),
    handler: ({ auth, query }) => branches.listBranches(auth, query.includeInactive),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a branch',
    description: 'Subject to the plan branch limit.',
    permission: 'branches.create',
    body: branchCreateSchema,
    response: branchDto,
    status: 201,
    handler: ({ req, auth, body }) => branches.createBranch(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a branch',
    permission: 'branches.view',
    params: idParams,
    response: branchDto,
    handler: ({ auth, params }) => branches.getBranch(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a branch',
    permission: 'branches.edit',
    params: idParams,
    body: branchUpdateSchema,
    response: branchDto,
    handler: ({ req, auth, params, body }) =>
      branches.updateBranch(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an unused branch',
    permission: 'branches.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await branches.deleteBranch(auth, params.id, requestMeta(req));
    },
  });
