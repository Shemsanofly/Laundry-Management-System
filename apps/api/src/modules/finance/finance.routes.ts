import {
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  invoiceCreateSchema,
  invoiceDetailDto,
  invoiceIssueSchema,
  invoiceSummaryDto,
  invoiceUpdateSchema,
  paymentCreateSchema,
  paymentDto,
  positiveMoneySchema,
  voidSchema,
} from '@linenflow/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { auditByUser } from '../../lib/audit.js';
import { sendCsv } from '../../lib/csv.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import { invoicePdf, receiptPdf } from '../documents/documents.service.js';
import * as finance from './finance.service.js';

function sendPdf(res: Response, { filename, buffer }: { filename: string; buffer: Buffer }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}

const invoiceFilters = z.object({
  search: searchQuery,
  status: z.enum(INVOICE_STATUSES).optional(),
  customerId: z.string().min(1).max(40).optional(),
  overdue: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export const invoicesRouter = new ApiRouter('/invoices', 'Invoicing')
  .route({
    method: 'get',
    path: '/',
    summary: 'List invoices',
    permission: 'invoices.view',
    query: invoiceFilters.extend(paginationQuery),
    response: paginatedSchema(invoiceSummaryDto),
    handler: ({ auth, query }) => finance.listInvoices(auth, query),
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Export the filtered invoice list as CSV',
    permission: 'invoices.export',
    query: invoiceFilters,
    handler: async ({ req, res, auth, query }) => {
      const page = await finance.listInvoices(auth, { ...query, page: 1, pageSize: 10_000 });
      await auditByUser(auth.db, auth, requestMeta(req), 'invoice.exported', 'invoice', '-', {
        rows: page.data.length,
      });
      sendCsv(
        res,
        `invoices-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'invoice_number',
          'status',
          'customer_code',
          'customer',
          'branch',
          'issue_date',
          'due_date',
          'currency',
          'total',
          'paid',
          'balance',
        ],
        page.data.map((i) => [
          i.invoiceNumber ?? 'DRAFT',
          i.status,
          i.customer.code,
          i.customer.name,
          i.branch.code,
          i.issueDate,
          i.dueDate,
          i.currency,
          i.total,
          i.amountPaid,
          i.balance,
        ]),
      );
    },
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a draft invoice from delivered orders',
    permission: 'invoices.create',
    body: invoiceCreateSchema,
    response: invoiceDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => finance.createInvoice(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get an invoice with lines, orders and payments',
    permission: 'invoices.view',
    params: idParams,
    response: invoiceDetailDto,
    handler: ({ auth, params }) => finance.getInvoice(auth, params.id),
  })
  .route({
    method: 'get',
    path: '/:id/pdf',
    summary: 'Invoice (PDF)',
    permission: 'invoices.view',
    params: idParams,
    handler: async ({ res, auth, params }) => sendPdf(res, await invoicePdf(auth, params.id)),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a draft invoice',
    permission: 'invoices.edit',
    params: idParams,
    body: invoiceUpdateSchema,
    response: invoiceDetailDto,
    handler: ({ req, auth, params, body }) =>
      finance.updateInvoice(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/issue',
    summary: 'Issue a draft invoice',
    description:
      'Assigns the invoice number and due date and completes the delivered orders on it.',
    permission: 'invoices.approve',
    params: idParams,
    body: invoiceIssueSchema,
    response: invoiceDetailDto,
    handler: ({ req, auth, params, body }) =>
      finance.issueInvoice(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/void',
    summary: 'Void an issued invoice without payments',
    permission: 'invoices.approve',
    params: idParams,
    body: voidSchema,
    response: invoiceDetailDto,
    handler: ({ req, auth, params, body }) =>
      finance.voidInvoice(auth, params.id, body.reason, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a draft invoice (its orders become invoiceable again)',
    permission: 'invoices.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await finance.deleteDraft(auth, params.id, requestMeta(req));
    },
  });

const paymentFilters = z.object({
  search: searchQuery,
  customerId: z.string().min(1).max(40).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  status: z.enum(['RECORDED', 'VOID']).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const paymentsRouter = new ApiRouter('/payments', 'Invoicing')
  .route({
    method: 'get',
    path: '/',
    summary: 'List recorded payments',
    permission: 'payments.view',
    query: paymentFilters.extend(paginationQuery),
    response: paginatedSchema(paymentDto),
    handler: ({ auth, query }) => finance.listPayments(auth, query),
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Export the filtered payments as CSV',
    permission: 'payments.export',
    query: paymentFilters,
    handler: async ({ req, res, auth, query }) => {
      const page = await finance.listPayments(auth, { ...query, page: 1, pageSize: 10_000 });
      await auditByUser(auth.db, auth, requestMeta(req), 'payment.exported', 'payment', '-', {
        rows: page.data.length,
      });
      sendCsv(
        res,
        `payments-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'receipt_number',
          'status',
          'received_at_utc',
          'customer_code',
          'customer',
          'method',
          'reference',
          'currency',
          'amount',
          'allocated',
          'unapplied',
        ],
        page.data.map((p) => [
          p.receiptNumber,
          p.status,
          p.receivedAt,
          p.customer.code,
          p.customer.name,
          p.method,
          p.reference,
          p.currency,
          p.amount,
          p.allocated,
          p.unapplied,
        ]),
      );
    },
  })
  .route({
    method: 'get',
    path: '/open-invoices',
    summary: 'Open invoices of a customer, oldest first',
    anyPermission: ['payments.create', 'invoices.view'],
    query: z.object({ customerId: z.string().min(1).max(40) }),
    response: z.object({ data: z.array(invoiceSummaryDto) }),
    handler: ({ auth, query }) => finance.openInvoicesFor(auth, query.customerId),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Record a payment received',
    description:
      'LinenFlow records payments received outside the system (cash, bank, mobile money); it does not move money. Retrying with the same `idempotencyKey` returns the payment already recorded.',
    permission: 'payments.create',
    body: paymentCreateSchema,
    response: paymentDto,
    status: 201,
    handler: ({ req, auth, body }) => finance.recordPayment(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a payment',
    permission: 'payments.view',
    params: idParams,
    response: paymentDto,
    handler: ({ auth, params }) => finance.getPayment(auth, params.id),
  })
  .route({
    method: 'get',
    path: '/:id/receipt.pdf',
    summary: 'Payment receipt (PDF)',
    permission: 'payments.view',
    params: idParams,
    handler: async ({ res, auth, params }) => sendPdf(res, await receiptPdf(auth, params.id)),
  })
  .route({
    method: 'post',
    path: '/:id/allocations',
    summary: 'Apply unapplied credit to invoices',
    permission: 'payments.create',
    params: idParams,
    body: z.object({
      allocations: z
        .array(z.object({ invoiceId: z.string().min(1), amount: positiveMoneySchema }))
        .min(1)
        .max(100),
    }),
    response: paymentDto,
    handler: ({ req, auth, params, body }) =>
      finance.allocatePayment(auth, params.id, body.allocations, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/void',
    summary: 'Void a payment and reverse its allocations',
    permission: 'payments.approve',
    params: idParams,
    body: voidSchema,
    response: paymentDto,
    handler: ({ req, auth, params, body }) =>
      finance.voidPayment(auth, params.id, body.reason, requestMeta(req)),
  });
