import {
  QUOTATION_FILTERS,
  quotationAcceptSchema,
  quotationDeclineSchema,
  quotationDefaultsDto,
  quotationDetailDto,
  quotationInputSchema,
  quotationSummaryDto,
  voidSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { auditByUser } from '../../lib/audit.js';
import { sendCsv } from '../../lib/csv.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { sendPdf } from '../../lib/pdf-response.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import { quotationPdf } from '../documents/documents.service.js';
import * as quotations from './quotations.service.js';

const filters = z.object({
  search: searchQuery,
  status: z.enum(QUOTATION_FILTERS).optional(),
  customerId: z.string().min(1).max(40).optional(),
  /** Created on or after / on or before (calendar dates). */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export const quotationsRouter = new ApiRouter('/quotations', 'Quotations')
  .route({
    method: 'get',
    path: '/',
    summary: 'List quotations',
    description:
      'Status `SENT` lists quotations awaiting an answer that are still valid; `EXPIRED` lists sent ones past their validity date.',
    permission: 'quotations.view',
    query: filters.extend(paginationQuery),
    response: paginatedSchema(quotationSummaryDto),
    handler: ({ auth, query }) => quotations.listQuotations(auth, query),
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Export the filtered quotations as CSV',
    permission: 'quotations.export',
    query: filters,
    handler: async ({ req, res, auth, query }) => {
      const page = await quotations.listQuotations(auth, { ...query, page: 1, pageSize: 10_000 });
      await auditByUser(auth.db, auth, requestMeta(req), 'quotation.exported', 'quotation', '-', {
        rows: page.data.length,
      });
      sendCsv(
        res,
        `quotations-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'quotation_number',
          'status',
          'customer_code',
          'customer',
          'title',
          'issue_date',
          'valid_until',
          'currency',
          'subtotal',
          'vat',
          'total',
          'price_list',
        ],
        page.data.map((q) => [
          q.quotationNumber,
          q.expired ? 'EXPIRED' : q.status,
          q.customer.code,
          q.customer.name,
          q.title,
          q.issueDate,
          q.validUntil,
          q.currency,
          q.subtotal,
          q.taxTotal,
          q.total,
          q.priceList?.name ?? null,
        ]),
      );
    },
  })
  .route({
    method: 'get',
    path: '/defaults',
    summary: 'Starting values for a new quotation',
    description:
      "The workspace's today, a default validity date and the VAT rate drafts are priced at.",
    anyPermission: ['quotations.create', 'quotations.edit'],
    response: quotationDefaultsDto,
    handler: ({ auth }) => quotations.quotationDefaults(auth),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a draft quotation',
    description: 'VAT follows the workspace setting; the currency defaults to the customer’s.',
    permission: 'quotations.create',
    body: quotationInputSchema,
    response: quotationDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => quotations.createQuotation(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a quotation with its lines and history',
    permission: 'quotations.view',
    params: idParams,
    response: quotationDetailDto,
    handler: ({ auth, params }) => quotations.getQuotation(auth, params.id),
  })
  .route({
    method: 'put',
    path: '/:id',
    summary: 'Replace a draft quotation (sent quotations cannot change)',
    permission: 'quotations.edit',
    params: idParams,
    body: quotationInputSchema,
    response: quotationDetailDto,
    handler: ({ req, auth, params, body }) =>
      quotations.updateQuotation(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a draft quotation',
    permission: 'quotations.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await quotations.deleteQuotation(auth, params.id, requestMeta(req));
    },
  })
  .route({
    method: 'get',
    path: '/:id/pdf',
    summary: 'Quotation (PDF, in the user’s language)',
    permission: 'quotations.view',
    params: idParams,
    handler: async ({ res, auth, params }) => sendPdf(res, await quotationPdf(auth, params.id)),
  })
  .route({
    method: 'post',
    path: '/:id/copy',
    summary: 'Copy a quotation into a new draft (to revise it)',
    permission: 'quotations.create',
    params: idParams,
    response: quotationDetailDto,
    status: 201,
    handler: ({ req, auth, params }) => quotations.copyQuotation(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/send',
    summary: 'Send a draft: it is numbered, frozen and shown in the customer portal',
    permission: 'quotations.approve',
    params: idParams,
    response: quotationDetailDto,
    handler: ({ req, auth, params }) => quotations.sendQuotation(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/accept',
    summary: 'Record that the customer accepted (while the quotation is valid)',
    permission: 'quotations.approve',
    params: idParams,
    body: quotationAcceptSchema,
    response: quotationDetailDto,
    handler: ({ req, auth, params, body }) =>
      quotations.recordAcceptance(auth, params.id, body.note ?? null, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/decline',
    summary: 'Record that the customer declined',
    permission: 'quotations.approve',
    params: idParams,
    body: quotationDeclineSchema,
    response: quotationDetailDto,
    handler: ({ req, auth, params, body }) =>
      quotations.recordDecline(auth, params.id, body.reason, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Withdraw a sent quotation awaiting an answer',
    permission: 'quotations.approve',
    params: idParams,
    body: voidSchema,
    response: quotationDetailDto,
    handler: ({ req, auth, params, body }) =>
      quotations.cancelQuotation(auth, params.id, body.reason, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/price-list',
    summary: 'Make a customer price list from an accepted quotation',
    description:
      'Uses the lines that name a service and linen type. The list is valid from today and prices the customer’s orders unless an active contract names another list. Once per quotation.',
    permission: ['quotations.approve', 'pricing.create'],
    params: idParams,
    response: quotationDetailDto,
    handler: ({ req, auth, params }) =>
      quotations.convertToPriceList(auth, params.id, requestMeta(req)),
  });
