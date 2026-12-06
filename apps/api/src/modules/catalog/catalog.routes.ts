import {
  linenCategoryDto,
  linenCategoryInputSchema,
  linenCategoryUpdateSchema,
  serviceDto,
  serviceInputSchema,
  serviceUpdateSchema,
  type PermissionKey,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as catalog from './catalog.service.js';

/** The catalog is needed to price lists and to create or read orders. */
const CATALOG_READERS: PermissionKey[] = ['pricing.view', 'orders.view', 'orders.create'];

const listQuery = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const servicesRouter = new ApiRouter('/services', 'Catalog')
  .route({
    method: 'get',
    path: '/',
    summary: 'List laundry services',
    anyPermission: CATALOG_READERS,
    query: listQuery,
    response: z.object({ data: z.array(serviceDto) }),
    handler: ({ auth, query }) => catalog.listServices(auth, query.includeInactive),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a service',
    permission: 'pricing.create',
    body: serviceInputSchema,
    response: serviceDto,
    status: 201,
    handler: ({ req, auth, body }) => catalog.createService(auth, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a service',
    permission: 'pricing.edit',
    params: idParams,
    body: serviceUpdateSchema,
    response: serviceDto,
    handler: ({ req, auth, params, body }) =>
      catalog.updateService(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an unused service',
    permission: 'pricing.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await catalog.deleteService(auth, params.id, requestMeta(req));
    },
  });

export const linenCategoriesRouter = new ApiRouter('/linen-categories', 'Catalog')
  .route({
    method: 'get',
    path: '/',
    summary: 'List linen categories',
    anyPermission: CATALOG_READERS,
    query: listQuery,
    response: z.object({ data: z.array(linenCategoryDto) }),
    handler: ({ auth, query }) => catalog.listLinenCategories(auth, query.includeInactive),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a linen category',
    permission: 'pricing.create',
    body: linenCategoryInputSchema,
    response: linenCategoryDto,
    status: 201,
    handler: ({ req, auth, body }) => catalog.createLinenCategory(auth, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a linen category',
    permission: 'pricing.edit',
    params: idParams,
    body: linenCategoryUpdateSchema,
    response: linenCategoryDto,
    handler: ({ req, auth, params, body }) =>
      catalog.updateLinenCategory(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an unused linen category',
    permission: 'pricing.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await catalog.deleteLinenCategory(auth, params.id, requestMeta(req));
    },
  });
