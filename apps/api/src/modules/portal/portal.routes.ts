import {
  COLLECTION_REQUEST_STATUSES,
  COMPLAINT_STATUSES,
  collectionRequestCreateSchema,
  collectionRequestDto,
  complaintDetailDto,
  complaintSummaryDto,
  deliveryConfirmSchema,
  portalAccountDto,
  portalAgreementDto,
  portalBalanceDto,
  portalComplaintCreateSchema,
  portalComplaintMessageSchema,
  portalDeliveryDto,
  portalCreditNoteDto,
  portalInvoiceDto,
  portalIssueDto,
  portalMonthSchema,
  portalMonthlyReportDto,
  portalOrderDetailDto,
  portalOrderSummaryDto,
  portalOverviewDto,
  portalPaymentDto,
  customerStatementDto,
  portalQuotationDto,
  quotationAcceptSchema,
  quotationDeclineSchema,
  statementQuerySchema,
} from '@linenflow/shared';
import { sendPdf } from '../../lib/pdf-response.js';
import { z } from 'zod';
import { fileStorage } from '../../integrations/storage/storage.js';
import { ApiRouter } from '../../lib/api-router.js';
import { notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { idParams } from '../auth/auth.schemas.js';
import * as requests from '../collection-requests/requests.service.js';
import * as complaints from '../complaints/complaints.service.js';
import {
  creditNotePdf,
  deliveryNotePdf,
  invoicePdf,
  quotationPdf,
  statementPdf,
} from '../documents/documents.service.js';
import {
  assertOwnQuotation,
  listPortalQuotations,
  portalAnswer,
} from '../finance/quotations.service.js';
import { portalStatement } from '../finance/statements.service.js';
import * as portal from './portal.service.js';
import { monthlyReportPdf } from './report-pdf.js';

/**
 * The B2B customer portal. Only customer-portal accounts may call these routes
 * (`audience: 'CUSTOMER'`), and every handler is scoped to the account's own organisation.
 */

async function userLocale(auth: AuthContext): Promise<'en' | 'sw'> {
  const user = await auth.db.user.findFirst({
    where: { id: auth.userId },
    select: { locale: true },
  });
  return user?.locale === 'sw' ? 'sw' : 'en';
}

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

const stopParams = z.object({ stopId: z.string().min(1).max(40) });
const monthQuery = z.object({ month: portalMonthSchema.optional() });

export const portalRouter = new ApiRouter('/portal', 'Customer portal')
  .route({
    method: 'get',
    path: '/account',
    summary: 'The signed-in customer, its locations and the linen types it can request',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    response: portalAccountDto,
    handler: ({ auth }) => portal.getAccount(auth),
  })
  .route({
    method: 'get',
    path: '/overview',
    summary: 'Portal home: active orders, balance, open issues and upcoming collections',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    response: portalOverviewDto,
    handler: ({ auth }) => portal.getOverview(auth),
  })
  .route({
    method: 'get',
    path: '/orders',
    summary: "List the customer's orders",
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: z
      .object({ view: z.enum(['active', 'history', 'all']).default('all'), search: searchQuery })
      .extend(paginationQuery),
    response: paginatedSchema(portalOrderSummaryDto),
    handler: ({ auth, query }) => portal.listOrders(auth, query),
  })
  .route({
    method: 'get',
    path: '/orders/:id',
    summary: 'Order with linen counts, progress, issues and deliveries',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    params: idParams,
    response: portalOrderDetailDto,
    handler: ({ auth, params }) => portal.getOrder(auth, params.id),
  })
  .route({
    method: 'get',
    path: '/orders/:id/delivery-note.pdf',
    summary: 'Delivery note (PDF)',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    params: idParams,
    handler: async ({ res, auth, params }) => {
      await portal.assertOwnOrder(auth, params.id);
      sendPdf(res, await deliveryNotePdf(auth, params.id));
    },
  })
  .route({
    method: 'post',
    path: '/orders/:id/confirm-delivery',
    summary: 'Confirm a delivery, or dispute it (which opens a complaint)',
    audience: 'CUSTOMER',
    permission: 'portal.approve',
    params: idParams,
    body: deliveryConfirmSchema,
    response: portalOrderDetailDto,
    handler: ({ req, auth, params, body }) =>
      portal.confirmDelivery(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/deliveries',
    summary: 'Delivery history with recipients and signatures',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: z.object(paginationQuery),
    response: paginatedSchema(portalDeliveryDto),
    handler: ({ auth, query }) => portal.listDeliveries(auth, query),
  })
  .route({
    method: 'get',
    path: '/deliveries/:stopId/signature',
    summary: 'Signature captured at a delivery (image)',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    params: stopParams,
    handler: async ({ res, auth, params }) => {
      const file = await portal.signatureOf(auth, params.stopId);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Length', String(file.sizeBytes));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      await new Promise<void>((resolve, reject) => {
        const stream = fileStorage().read(file.storageKey);
        stream.on('error', (err) => {
          logger.error({ err, attachmentId: file.id }, 'signature read failed');
          if (!res.headersSent) reject(notFound('Signature'));
          else res.destroy(err);
        });
        stream.on('end', () => resolve());
        stream.pipe(res);
      });
    },
  })
  .route({
    method: 'get',
    path: '/issues',
    summary: 'Missing, damaged and other linen issues on the customer’s orders',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: z
      .object({ status: z.enum(['OPEN', 'RESOLVED', 'WRITTEN_OFF']).optional() })
      .extend(paginationQuery),
    response: paginatedSchema(portalIssueDto),
    handler: ({ auth, query }) => portal.listIssues(auth, query),
  })
  .route({
    method: 'get',
    path: '/collection-requests',
    summary: 'Collection requests of the customer',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: z
      .object({ status: z.enum(COLLECTION_REQUEST_STATUSES).optional() })
      .extend(paginationQuery),
    response: paginatedSchema(collectionRequestDto),
    handler: ({ auth, query }) => requests.portalListRequests(auth, query),
  })
  .route({
    method: 'post',
    path: '/collection-requests',
    summary: 'Request a collection',
    audience: 'CUSTOMER',
    permission: 'portal.create',
    body: collectionRequestCreateSchema,
    response: collectionRequestDto,
    status: 201,
    handler: async ({ req, auth, body }) => {
      const settings = await auth.db.tenantSettings.findFirst({
        where: {},
        select: { timezone: true },
      });
      return requests.portalCreateRequest(
        auth,
        body,
        requestMeta(req),
        settings?.timezone ?? 'Africa/Dar_es_Salaam',
      );
    },
  })
  .route({
    method: 'get',
    path: '/collection-requests/:id',
    summary: 'A collection request of the customer',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    params: idParams,
    response: collectionRequestDto,
    handler: ({ auth, params }) => requests.portalGetRequest(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/collection-requests/:id/cancel',
    summary: 'Cancel a request that has not been scheduled yet',
    audience: 'CUSTOMER',
    permission: 'portal.create',
    params: idParams,
    response: collectionRequestDto,
    handler: ({ req, auth, params }) =>
      requests.portalCancelRequest(auth, params.id, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/complaints',
    summary: 'Complaints of the customer',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: z
      .object({ status: z.enum([...COMPLAINT_STATUSES, 'open']).optional() })
      .extend(paginationQuery),
    response: paginatedSchema(complaintSummaryDto),
    handler: ({ auth, query }) => complaints.portalListComplaints(auth, query),
  })
  .route({
    method: 'post',
    path: '/complaints',
    summary: 'Raise a complaint',
    audience: 'CUSTOMER',
    permission: 'portal.create',
    body: portalComplaintCreateSchema,
    response: complaintDetailDto,
    status: 201,
    handler: ({ req, auth, body }) =>
      complaints.portalCreateComplaint(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/complaints/:id',
    summary: 'A complaint with its conversation (internal notes are never included)',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    params: idParams,
    response: complaintDetailDto,
    handler: ({ auth, params }) => complaints.portalGetComplaint(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/complaints/:id/messages',
    summary: 'Reply on a complaint (reopens a resolved one)',
    audience: 'CUSTOMER',
    permission: 'portal.create',
    params: idParams,
    body: portalComplaintMessageSchema,
    response: complaintDetailDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      complaints.portalAddMessage(auth, params.id, body.body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/agreements',
    summary: 'Service agreements with SLA terms and prices',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    response: z.array(portalAgreementDto),
    handler: ({ auth }) => portal.listAgreements(auth),
  })
  .route({
    method: 'get',
    path: '/invoices',
    summary: 'Issued invoices of the customer',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    query: z
      .object({ status: z.enum(['open', 'paid', 'void']).optional() })
      .extend(paginationQuery),
    response: paginatedSchema(portalInvoiceDto),
    handler: ({ auth, query }) => portal.listInvoices(auth, query),
  })
  .route({
    method: 'get',
    path: '/invoices/:id/pdf',
    summary: 'Download an invoice (PDF)',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    params: idParams,
    handler: async ({ res, auth, params }) => {
      await portal.assertOwnInvoice(auth, params.id);
      sendPdf(res, await invoicePdf(auth, params.id));
    },
  })
  .route({
    method: 'get',
    path: '/credit-notes',
    summary: 'Credit notes against the customer’s invoices',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    query: z.object(paginationQuery),
    response: paginatedSchema(portalCreditNoteDto),
    handler: ({ auth, query }) => portal.listCreditNotes(auth, query),
  })
  .route({
    method: 'get',
    path: '/credit-notes/:id/pdf',
    summary: 'Download a credit note (PDF)',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    params: idParams,
    handler: async ({ res, auth, params }) => {
      await portal.assertOwnCreditNote(auth, params.id);
      sendPdf(res, await creditNotePdf(auth, params.id));
    },
  })
  .route({
    method: 'get',
    path: '/quotations',
    summary: 'Quotations sent to the customer, with their lines',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    query: z.object(paginationQuery),
    response: paginatedSchema(portalQuotationDto),
    handler: ({ auth, query }) => listPortalQuotations(auth, query),
  })
  .route({
    method: 'get',
    path: '/quotations/:id/pdf',
    summary: 'Download a quotation (PDF)',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    params: idParams,
    handler: async ({ res, auth, params }) => {
      await assertOwnQuotation(auth, params.id);
      sendPdf(res, await quotationPdf(auth, params.id));
    },
  })
  .route({
    method: 'post',
    path: '/quotations/:id/accept',
    summary: 'Accept a quotation that is still valid',
    audience: 'CUSTOMER',
    permission: ['portal_billing.view', 'portal.approve'],
    params: idParams,
    body: quotationAcceptSchema,
    response: portalQuotationDto,
    handler: ({ req, auth, params, body }) =>
      portalAnswer(
        auth,
        params.id,
        { status: 'ACCEPTED', note: body.note ?? null },
        requestMeta(req),
      ),
  })
  .route({
    method: 'post',
    path: '/quotations/:id/decline',
    summary: 'Decline a quotation, with a reason',
    audience: 'CUSTOMER',
    permission: ['portal_billing.view', 'portal.approve'],
    params: idParams,
    body: quotationDeclineSchema,
    response: portalQuotationDto,
    handler: ({ req, auth, params, body }) =>
      portalAnswer(auth, params.id, { status: 'DECLINED', note: body.reason }, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/statement',
    summary: 'Account statement for a period and currency',
    description:
      'Opening balance, invoices, credit notes and payments in the period (voids as reversing entries), closing balance, and today’s open invoices with aging. Defaults: the last three calendar months to today, in the customer’s currency.',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    query: statementQuerySchema,
    response: customerStatementDto,
    handler: ({ auth, query }) => portalStatement(auth, query),
  })
  .route({
    method: 'get',
    path: '/statement.pdf',
    summary: 'Download the account statement (PDF, in the user’s language)',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    query: statementQuerySchema,
    handler: async ({ res, auth, query }) =>
      sendPdf(res, await statementPdf(auth, await portalStatement(auth, query))),
  })
  .route({
    method: 'get',
    path: '/balance',
    summary: 'Outstanding balance with aging',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    response: portalBalanceDto,
    handler: ({ auth }) => portal.getBalance(auth),
  })
  .route({
    method: 'get',
    path: '/payments',
    summary: 'Payments recorded for the customer',
    audience: 'CUSTOMER',
    permission: 'portal_billing.view',
    query: z.object(paginationQuery),
    response: paginatedSchema(portalPaymentDto),
    handler: ({ auth, query }) => portal.listPayments(auth, query),
  })
  .route({
    method: 'get',
    path: '/reports/monthly',
    summary: 'Monthly laundry report (defaults to the current month)',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: monthQuery,
    response: portalMonthlyReportDto,
    handler: ({ auth, query }) => portal.monthlyReport(auth, query.month ?? currentMonth()),
  })
  .route({
    method: 'get',
    path: '/reports/monthly.pdf',
    summary: 'Monthly laundry report (PDF, in the user’s language)',
    audience: 'CUSTOMER',
    permission: 'portal.view',
    query: monthQuery,
    handler: async ({ res, auth, query }) => {
      const report = await portal.monthlyReport(auth, query.month ?? currentMonth());
      sendPdf(res, await monthlyReportPdf(auth, report, await userLocale(auth)));
    },
  });
