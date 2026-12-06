import {
  orderBagCreateSchema,
  orderBagUpdateSchema,
  orderDetailDto,
  scanEventCreateSchema,
  scanEventDto,
  scanResolveDto,
  scanResolveQuery,
} from '@linenflow/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { idempotent } from '../../lib/idempotency.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import { batchLabelPdf, collectionReceiptPdf, orderLabelsPdf } from './labels.service.js';
import * as scanning from './scanning.service.js';

function sendPdf(res: Response, file: { filename: string; buffer: Buffer }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.buffer);
}

const bagParams = z.object({ id: z.string().min(1).max(40), bagId: z.string().min(1).max(40) });

/** Bags, tags and the scan trail of an order (mounted next to the orders router). */
export const orderLabelsRouter = new ApiRouter('/orders', 'Labels and scanning')
  .route({
    method: 'post',
    path: '/:id/bags',
    summary: 'Add labelled bags to an order',
    description: 'Bag codes are `{orderNumber}-B01`, `-B02` … in the order they are added.',
    permission: 'orders.edit',
    params: idParams,
    body: orderBagCreateSchema,
    response: orderDetailDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      scanning.addBags(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id/bags/:bagId',
    summary: 'Change a bag’s label or piece count',
    permission: 'orders.edit',
    params: bagParams,
    body: orderBagUpdateSchema,
    response: orderDetailDto,
    handler: ({ req, auth, params, body }) =>
      scanning.updateBag(auth, params.id, params.bagId, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id/bags/:bagId',
    summary: 'Remove a bag that was never scanned',
    permission: 'orders.edit',
    params: bagParams,
    response: orderDetailDto,
    handler: ({ req, auth, params }) =>
      scanning.deleteBag(auth, params.id, params.bagId, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id/scans',
    summary: 'Scan trail of an order and its bags',
    anyPermission: ['orders.view', 'logistics.view_assigned'],
    params: idParams,
    response: z.object({ data: z.array(scanEventDto) }),
    handler: ({ auth, params }) => scanning.orderScans(auth, params.id),
  })
  .route({
    method: 'get',
    path: '/:id/labels.pdf',
    summary: 'Order and bag tags with QR codes and barcodes (PDF, 100 × 62 mm pages)',
    permission: 'orders.view',
    params: idParams,
    handler: async ({ res, auth, params }) => sendPdf(res, await orderLabelsPdf(auth, params.id)),
  })
  .route({
    method: 'get',
    path: '/:id/collection-receipt.pdf',
    summary: 'Collection receipt with the counts, the signature and a QR code (PDF)',
    permission: 'orders.view',
    params: idParams,
    handler: async ({ res, auth, params }) =>
      sendPdf(res, await collectionReceiptPdf(auth, params.id)),
  });

export const batchLabelRouter = new ApiRouter('/batches', 'Labels and scanning').route({
  method: 'get',
  path: '/:id/label.pdf',
  summary: 'Batch tag with a QR code and barcode (PDF)',
  permission: 'production.view',
  params: idParams,
  handler: async ({ res, auth, params }) => sendPdf(res, await batchLabelPdf(auth, params.id)),
});

export const scanRouter = new ApiRouter('/scan', 'Labels and scanning').route({
  method: 'get',
  path: '/resolve',
  summary: 'Look up a scanned code (order, bag or batch)',
  description:
    'Drivers can only resolve orders on their own planned or in-progress runs; other codes read as not found.',
  anyPermission: ['orders.view', 'logistics.view_assigned', 'production.view'],
  query: scanResolveQuery,
  response: scanResolveDto,
  handler: ({ auth, query }) => scanning.resolveCode(auth, query.code),
});

export const scanEventsRouter = new ApiRouter('/scan-events', 'Labels and scanning').route({
  method: 'post',
  path: '/',
  summary: 'Record a label scan at a checkpoint',
  description:
    '`scannedAt` is the device time (offline scans sync later; future times are clamped, scans older than 7 days are refused). A repeated `clientEventId` returns the scan stored the first time.',
  permission: 'linen_tracking.create',
  body: scanEventCreateSchema,
  response: scanEventDto,
  status: 201,
  middleware: [idempotent()],
  handler: ({ auth, body }) => scanning.recordScan(auth, body),
});
