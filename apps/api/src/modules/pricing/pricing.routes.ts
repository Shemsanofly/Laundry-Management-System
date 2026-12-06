import {
  priceListDetailDto,
  priceListDto,
  priceListInputSchema,
  priceListItemsSchema,
  priceListUpdateSchema,
  priceQuoteDto,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as pricing from './pricing.service.js';

export const priceListsRouter = new ApiRouter('/price-lists', 'Pricing')
  .route({
    method: 'get',
    path: '/',
    summary: 'List price lists',
    permission: 'pricing.view',
    query: z.object({ customerId: z.string().min(1).max(40).optional() }),
    response: z.object({ data: z.array(priceListDto) }),
    handler: ({ auth, query }) => pricing.listPriceLists(auth, query.customerId),
  })
  .route({
    method: 'get',
    path: '/quote',
    summary: 'Effective prices for a customer',
    description:
      'Resolves the active contract price list, then the customer price list, then the default list in the customer currency.',
    anyPermission: ['pricing.view', 'orders.create', 'orders.edit'],
    query: z.object({ customerId: z.string().min(1).max(40) }),
    response: priceQuoteDto,
    handler: ({ auth, query }) => pricing.quoteForCustomer(auth, query.customerId),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a price list',
    permission: 'pricing.create',
    body: priceListInputSchema,
    response: priceListDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => pricing.createPriceList(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a price list with its prices',
    permission: 'pricing.view',
    params: idParams,
    response: priceListDetailDto,
    handler: ({ auth, params }) => pricing.getPriceList(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a price list',
    permission: 'pricing.edit',
    params: idParams,
    body: priceListUpdateSchema,
    response: priceListDetailDto,
    handler: ({ req, auth, params, body }) =>
      pricing.updatePriceList(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'put',
    path: '/:id/items',
    summary: 'Replace the prices on a price list',
    permission: 'pricing.edit',
    params: idParams,
    body: priceListItemsSchema,
    response: priceListDetailDto,
    handler: ({ req, auth, params, body }) =>
      pricing.replacePriceListItems(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an unused price list',
    permission: 'pricing.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await pricing.deletePriceList(auth, params.id, requestMeta(req));
    },
  });
