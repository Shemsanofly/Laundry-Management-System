import {
  RECURRING_INVOICE_STATUSES,
  recurringInvoiceDetailDto,
  recurringInvoiceInputSchema,
  recurringInvoiceSummaryDto,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as recurring from './recurring-invoices.service.js';

const filters = z.object({
  search: searchQuery,
  status: z.enum(RECURRING_INVOICE_STATUSES).optional(),
  customerId: z.string().min(1).max(40).optional(),
});

export const recurringInvoicesRouter = new ApiRouter('/recurring-invoices', 'Recurring invoices')
  .route({
    method: 'get',
    path: '/',
    summary: 'List recurring invoice schedules',
    permission: 'invoices.view',
    query: filters.extend(paginationQuery),
    response: paginatedSchema(recurringInvoiceSummaryDto),
    handler: ({ auth, query }) => recurring.listRecurringInvoices(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a recurring invoice schedule',
    description:
      'Each period is billed, in arrears, on the day after it ends, as the person who saved the schedule. Issuing automatically also needs `invoices.approve`.',
    permission: 'invoices.create',
    body: recurringInvoiceInputSchema,
    response: recurringInvoiceDetailDto,
    status: 201,
    handler: ({ req, auth, body }) =>
      recurring.createRecurringInvoice(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a schedule with its fixed charges and recent runs',
    permission: 'invoices.view',
    params: idParams,
    response: recurringInvoiceDetailDto,
    handler: ({ auth, params }) => recurring.getRecurringInvoice(auth, params.id),
  })
  .route({
    method: 'put',
    path: '/:id',
    summary: 'Replace a schedule (the editor becomes the person it runs as)',
    description:
      'Customer, frequency and start date are fixed once a period has been billed (409 `RECURRING_STARTED`); an ended schedule cannot change (409 `RECURRING_ENDED`).',
    permission: 'invoices.create',
    params: idParams,
    body: recurringInvoiceInputSchema,
    response: recurringInvoiceDetailDto,
    handler: ({ req, auth, params, body }) =>
      recurring.updateRecurringInvoice(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/pause',
    summary: 'Pause an active schedule',
    permission: 'invoices.create',
    params: idParams,
    response: recurringInvoiceDetailDto,
    handler: ({ req, auth, params }) =>
      recurring.pauseRecurringInvoice(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/resume',
    summary: 'Resume a paused schedule from the period still open',
    description: 'Periods that ended while it was paused are not billed.',
    permission: 'invoices.create',
    params: idParams,
    response: recurringInvoiceDetailDto,
    handler: ({ req, auth, params }) =>
      recurring.resumeRecurringInvoice(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/end',
    summary: 'End a schedule for good',
    permission: 'invoices.create',
    params: idParams,
    response: recurringInvoiceDetailDto,
    handler: ({ req, auth, params }) =>
      recurring.endRecurringInvoice(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/run',
    summary: 'Bill the periods that have ended now, without waiting for the next job run',
    permission: 'invoices.create',
    params: idParams,
    response: recurringInvoiceDetailDto,
    handler: ({ auth, params }) => recurring.runRecurringInvoiceNow(auth, params.id),
  });
