import {
  PAYMENT_REQUEST_STATUSES,
  invoicePaymentRequestsDto,
  paymentCollectionStatusDto,
  paymentRequestCreateSchema,
  paymentRequestDto,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { idempotent } from '../../lib/idempotency.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as collection from './payment-collection.service.js';
import { handleWebhook } from './settlement.js';

const NOTE =
  'LinenFlow ships no live mobile-money provider. Requests are possible only once a provider adapter has been registered and configured (docs/PAYMENTS.md).';

export const paymentCollectionRouter = new ApiRouter('/payment-collection', 'Payment collection')
  .route({
    method: 'get',
    path: '/status',
    summary: 'Whether mobile-money payment requests are available in this workspace',
    description: `Never answers 402, so the app can hide the feature. ${NOTE}`,
    anyPermission: ['payments.view', 'payments.create', 'invoices.view'],
    response: paymentCollectionStatusDto,
    handler: ({ auth }) => collection.collectionStatus(auth),
  })
  .route({
    method: 'get',
    path: '/requests',
    summary: 'List mobile-money payment requests',
    permission: 'payments.view',
    feature: 'mobileMoneyPayments',
    query: z
      .object({
        search: searchQuery,
        status: z.enum(PAYMENT_REQUEST_STATUSES).optional(),
        customerId: z.string().min(1).max(40).optional(),
        invoiceId: z.string().min(1).max(40).optional(),
      })
      .extend(paginationQuery),
    response: paginatedSchema(paymentRequestDto),
    handler: ({ auth, query }) => collection.listRequests(auth, query),
  })
  .route({
    method: 'post',
    path: '/requests',
    summary: 'Ask a customer to pay an invoice from a mobile-money wallet',
    description: `The invoice must be issued with a balance; the amount may not exceed the balance less other open requests. The provider is asked to prompt the customer's phone; a payment is recorded only when the provider confirms it. Send an \`Idempotency-Key\` header to make retries safe. ${NOTE}`,
    permission: 'payments.create',
    feature: 'mobileMoneyPayments',
    middleware: [idempotent()],
    body: paymentRequestCreateSchema,
    response: paymentRequestDto,
    status: 201,
    handler: ({ req, auth, body }) => collection.createRequest(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/requests/:id',
    summary: 'Get a mobile-money payment request',
    permission: 'payments.view',
    feature: 'mobileMoneyPayments',
    params: idParams,
    response: paymentRequestDto,
    handler: ({ auth, params }) => collection.getRequest(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/requests/:id/cancel',
    summary: 'Cancel a pending request in LinenFlow',
    description:
      'Cancels the request locally only: the provider is not told, and a prompt already on the customer’s phone may still be approved. Such a late payment is not recorded automatically; staff are alerted to review it.',
    permission: 'payments.create',
    feature: 'mobileMoneyPayments',
    params: idParams,
    response: paymentRequestDto,
    handler: ({ req, auth, params }) =>
      collection.cancelRequest(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/invoices/:id/requests',
    summary: 'Mobile-money requests of an invoice, with the phone number to suggest',
    permission: 'payments.view',
    feature: 'mobileMoneyPayments',
    params: idParams,
    response: invoicePaymentRequestsDto,
    handler: ({ auth, params }) => collection.invoiceRequests(auth, params.id),
  })
  .publicRoute({
    method: 'post',
    path: '/webhooks/:provider',
    summary: 'Callback from a mobile-money provider',
    description:
      'Public endpoint for provider callbacks. The raw body is verified with the provider adapter’s signature check (401 when invalid); unknown or unconfigured providers answer 404. Each event is processed once; duplicates answer 200 without effect.',
    params: z.object({ provider: z.string().min(1).max(40) }),
    handler: async ({ req, res, params }) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const ack = await handleWebhook(params.provider, raw, req.headers);
      res.status(ack.status).json(ack.body);
    },
  });
