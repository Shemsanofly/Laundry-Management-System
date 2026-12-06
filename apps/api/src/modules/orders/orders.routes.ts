import {
  DISCREPANCY_STATUSES,
  DISCREPANCY_TYPES,
  ORDER_LANES,
  ORDER_STATUSES,
  countCorrectionSchema,
  discrepancyCreateSchema,
  discrepancyDto,
  discrepancyResolveSchema,
  orderCancelSchema,
  orderCreateSchema,
  dateOnlySchema,
  orderDetailDto,
  orderHoldSchema,
  orderItemsReplaceSchema,
  orderResumeSchema,
  orderSummaryDto,
  orderTransitionSchema,
  orderUpdateSchema,
  type OrderStatus,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { idempotent } from '../../lib/idempotency.js';
import { auditByUser } from '../../lib/audit.js';
import { sendCsv } from '../../lib/csv.js';
import { paginatedSchema, paginationQuery, searchQuery, sortOrder } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import { deliveryNotePdf } from '../documents/documents.service.js';
import * as orders from './orders.service.js';

const statusList = z
  .string()
  .max(400)
  .optional()
  .transform((v, ctx) => {
    if (!v) return undefined;
    const parts = v.split(',').filter(Boolean);
    const bad = parts.filter((p) => !(ORDER_STATUSES as readonly string[]).includes(p));
    if (bad.length) {
      ctx.addIssue({ code: 'custom', message: `Unknown status: ${bad.join(', ')}` });
      return z.NEVER;
    }
    return parts as OrderStatus[];
  });

const boolFlag = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true');

const filters = z.object({
  search: searchQuery,
  status: statusList,
  lane: z.enum(ORDER_LANES.map((l) => l.key) as [string, ...string[]]).optional(),
  customerId: z.string().min(1).max(40).optional(),
  branchId: z.string().min(1).max(40).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  overdue: boolFlag,
  uninvoiced: boolFlag,
  dueOn: dateOnlySchema.optional(),
  notOnRun: boolFlag,
  sort: z.enum(['createdAt', 'dueAt', 'orderNumber']).default('createdAt'),
  order: sortOrder,
});

export const ordersRouter = new ApiRouter('/orders', 'Orders')
  .route({
    method: 'get',
    path: '/',
    summary: 'List orders',
    permission: 'orders.view',
    query: filters.extend(paginationQuery),
    response: paginatedSchema(orderSummaryDto),
    handler: ({ auth, query }) => orders.listOrders(auth, query as orders.OrderListQuery),
  })
  .route({
    method: 'get',
    path: '/board',
    summary: 'Open orders for the production board',
    permission: 'orders.view',
    query: z.object({ branchId: z.string().min(1).max(40).optional() }),
    response: z.object({ data: z.array(orderSummaryDto), truncated: z.boolean() }),
    handler: ({ auth, query }) => orders.boardOrders(auth, query.branchId),
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Export the filtered order list as CSV',
    permission: 'orders.export',
    query: filters,
    handler: async ({ req, res, auth, query }) => {
      const page = await orders.listOrders(auth, {
        ...(query as Omit<orders.OrderListQuery, 'page' | 'pageSize'>),
        page: 1,
        pageSize: 10_000,
      });
      await auditByUser(auth.db, auth, requestMeta(req), 'order.exported', 'order', '-', {
        rows: page.data.length,
      });
      sendCsv(
        res,
        `orders-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'order_number',
          'status',
          'customer_code',
          'customer',
          'branch',
          'priority',
          'express',
          'pieces',
          'currency',
          'value',
          'due_at_utc',
          'created_at_utc',
          'invoice',
        ],
        page.data.map((o) => [
          o.orderNumber,
          o.status,
          o.customer.code,
          o.customer.name,
          o.branch.code,
          o.priority,
          o.isExpress ? 'yes' : 'no',
          o.pieces,
          o.currency,
          o.subtotal,
          o.dueAt,
          o.createdAt,
          o.invoice?.invoiceNumber ?? '',
        ]),
      );
    },
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create an order',
    description:
      'Prices are copied from the customer’s effective price list. Creating an order as RECEIVED (drop-off) also requires `linen_tracking.create`.',
    permission: 'orders.create',
    body: orderCreateSchema,
    response: orderDetailDto,
    status: 201,
    handler: ({ req, auth, body }) => orders.createOrder(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get an order with items, history, discrepancies and stops',
    permission: 'orders.view',
    params: idParams,
    response: orderDetailDto,
    handler: ({ auth, params }) => orders.getOrder(auth, params.id),
  })
  .route({
    method: 'get',
    path: '/:id/delivery-note.pdf',
    summary: 'Delivery note (PDF)',
    permission: 'orders.view',
    params: idParams,
    handler: async ({ res, auth, params }) => {
      const { filename, buffer } = await deliveryNotePdf(auth, params.id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(buffer);
    },
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update order details',
    permission: 'orders.edit',
    params: idParams,
    body: orderUpdateSchema,
    response: orderDetailDto,
    handler: ({ req, auth, params, body }) =>
      orders.updateOrder(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'put',
    path: '/:id/items',
    summary: 'Replace the order items (before washing starts)',
    permission: 'orders.edit',
    params: idParams,
    body: orderItemsReplaceSchema,
    response: orderDetailDto,
    handler: ({ req, auth, params, body }) =>
      orders.replaceItems(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/transition',
    summary: 'Move an order to the next workflow status',
    description:
      'Collection, receipt and delivery require a count of every item (and `linen_tracking.create`). Count mismatches raise discrepancies automatically.',
    permission: 'orders.edit',
    params: idParams,
    body: orderTransitionSchema,
    response: orderDetailDto,
    middleware: [idempotent()],
    handler: ({ req, auth, params, body }) =>
      orders.transitionOrder(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/hold',
    summary: 'Put an order on hold',
    permission: 'orders.edit',
    params: idParams,
    body: orderHoldSchema,
    response: orderDetailDto,
    handler: ({ req, auth, params, body }) =>
      orders.holdOrder(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/resume',
    summary: 'Resume an order that is on hold',
    permission: 'orders.edit',
    params: idParams,
    body: orderResumeSchema,
    response: orderDetailDto,
    handler: ({ req, auth, params, body }) =>
      orders.resumeOrder(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/cancel',
    summary: 'Cancel an order',
    description: 'Once washing has started, cancelling also requires `orders.approve`.',
    permission: 'orders.edit',
    params: idParams,
    body: orderCancelSchema,
    response: orderDetailDto,
    handler: ({ req, auth, params, body }) =>
      orders.cancelOrder(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'put',
    path: '/:id/counts',
    summary: 'Correct the counts taken at a checkpoint',
    permission: 'linen_tracking.approve',
    params: idParams,
    body: countCorrectionSchema,
    response: orderDetailDto,
    middleware: [idempotent()],
    handler: ({ req, auth, params, body }) =>
      orders.correctCounts(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/discrepancies',
    summary: 'Report damaged, stained or lost linen',
    permission: 'linen_tracking.create',
    params: idParams,
    body: discrepancyCreateSchema,
    response: orderDetailDto,
    status: 201,
    middleware: [idempotent()],
    handler: ({ req, auth, params, body }) =>
      orders.reportDiscrepancy(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a scheduled or cancelled order',
    permission: 'orders.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await orders.deleteOrder(auth, params.id, requestMeta(req));
    },
  });

export const discrepanciesRouter = new ApiRouter('/discrepancies', 'Linen tracking')
  .route({
    method: 'get',
    path: '/',
    summary: 'List linen discrepancies',
    permission: 'linen_tracking.view',
    query: z
      .object({
        status: z.enum(DISCREPANCY_STATUSES).optional(),
        type: z.enum(DISCREPANCY_TYPES).optional(),
        customerId: z.string().min(1).max(40).optional(),
        orderId: z.string().min(1).max(40).optional(),
      })
      .extend(paginationQuery),
    response: paginatedSchema(discrepancyDto),
    handler: ({ auth, query }) => orders.listDiscrepancies(auth, query),
  })
  .route({
    method: 'post',
    path: '/:id/resolve',
    summary: 'Resolve or write off a discrepancy',
    permission: 'linen_tracking.approve',
    params: idParams,
    body: discrepancyResolveSchema,
    response: discrepancyDto,
    handler: ({ req, auth, params, body }) =>
      orders.resolveDiscrepancy(auth, params.id, body, requestMeta(req)),
  });
