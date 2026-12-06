/**
 * Phase 4 field operations: bag labels, QR/barcode scans, proof of hand-over (signature and
 * photos) and the offline outbox. Shared by the API (validation, OpenAPI) and the web app.
 *
 * Label codes are the document numbers themselves: an order's code is its order number, a bag's
 * code is `${orderNumber}-B01`, a batch's code is its batch number. QR codes and Code 128
 * barcodes encode exactly that text, so a handheld scanner, the phone camera and a person typing
 * all produce the same value.
 */
import { z } from 'zod';
import { ORDER_STATUSES, type OrderStatus } from './orders.js';

export const SCAN_ENTITIES = ['ORDER', 'BAG', 'BATCH'] as const;
export type ScanEntity = (typeof SCAN_ENTITIES)[number];

export const SCAN_CHECKPOINTS = [
  'COLLECTED',
  'RECEIVED',
  'SORTED',
  'WASHING',
  'DRYING',
  'IRONING',
  'QUALITY_CONTROL',
  'PACKED',
  'LOADED',
  'DELIVERED',
] as const;
export type ScanCheckpoint = (typeof SCAN_CHECKPOINTS)[number];

/** The checkpoint a scan most likely records, given where the order is in the workflow. */
export const SUGGESTED_CHECKPOINT: Partial<Record<OrderStatus, ScanCheckpoint>> = {
  SCHEDULED_COLLECTION: 'COLLECTED',
  COLLECTED: 'RECEIVED',
  RECEIVED: 'SORTED',
  COUNTED_SORTED: 'WASHING',
  WASHING: 'WASHING',
  REWASH_REQUIRED: 'WASHING',
  DRYING: 'DRYING',
  IRONING: 'IRONING',
  QUALITY_CONTROL: 'QUALITY_CONTROL',
  PACKING: 'PACKED',
  READY_FOR_DELIVERY: 'LOADED',
  OUT_FOR_DELIVERY: 'DELIVERED',
  PARTIALLY_DELIVERED: 'DELIVERED',
};

/** Maximum bags added in one request, and on one order. */
export const MAX_BAGS_PER_ORDER = 99;

export const orderBagCreateSchema = z.object({
  count: z.number().int().min(1).max(50),
  label: z.string().trim().max(60).optional(),
  pieceCount: z.number().int().min(0).max(10000).optional(),
});
export type OrderBagCreateInput = z.input<typeof orderBagCreateSchema>;

export const orderBagUpdateSchema = z.object({
  label: z
    .string()
    .trim()
    .max(60)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  pieceCount: z.number().int().min(0).max(10000).nullable().optional(),
});
export type OrderBagUpdateInput = z.input<typeof orderBagUpdateSchema>;

export const orderBagDto = z.object({
  id: z.string(),
  code: z.string(),
  sequence: z.number().int(),
  label: z.string().nullable(),
  pieceCount: z.number().int().nullable(),
  lastCheckpoint: z.enum(SCAN_CHECKPOINTS).nullable(),
  lastScannedAt: z.string().nullable(),
});
export type OrderBagDto = z.infer<typeof orderBagDto>;

/** A label scan. `scannedAt` is the device's clock (offline scans are sent later). */
export const scanEventCreateSchema = z.object({
  code: z.string().trim().min(3).max(60),
  checkpoint: z.enum(SCAN_CHECKPOINTS),
  scannedAt: z.iso.datetime({ offset: true }),
  /** Generated once on the device; a replayed scan is stored only once. */
  clientEventId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{8,64}$/),
});
export type ScanEventCreateInput = z.input<typeof scanEventCreateSchema>;

export const scanEventDto = z.object({
  id: z.string(),
  entityType: z.enum(SCAN_ENTITIES),
  code: z.string(),
  checkpoint: z.enum(SCAN_CHECKPOINTS),
  scannedAt: z.string(),
  receivedAt: z.string(),
  scannedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  bag: z.object({ id: z.string(), code: z.string(), sequence: z.number().int() }).nullable(),
});
export type ScanEventDto = z.infer<typeof scanEventDto>;

export const scanResolveQuery = z.object({ code: z.string().trim().min(3).max(60) });

const resolvedOrder = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  version: z.number().int(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  branch: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  dueAt: z.string().nullable(),
  isExpress: z.boolean(),
  items: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      unit: z.enum(['PIECE', 'KG']),
      qtyExpected: z.number().int(),
      qtyCollected: z.number().int().nullable(),
      qtyReceived: z.number().int().nullable(),
      qtyDelivered: z.number().int().nullable(),
    }),
  ),
  bags: z.array(orderBagDto),
  /** Statuses this user may move the order to from the scan screen (no count required). */
  nextStatuses: z.array(z.enum(ORDER_STATUSES)),
  /** Statuses that also exist in the workflow but need counts (done from the order page). */
  countStatuses: z.array(z.enum(ORDER_STATUSES)),
  suggestedCheckpoint: z.enum(SCAN_CHECKPOINTS).nullable(),
  canScan: z.boolean(),
});

export const scanResolveDto = z.object({
  kind: z.enum(SCAN_ENTITIES),
  code: z.string(),
  order: resolvedOrder.nullable(),
  bag: orderBagDto.nullable(),
  batch: z
    .object({
      id: z.string(),
      batchNumber: z.string(),
      stage: z.string(),
      status: z.string(),
      machine: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
      orders: z.array(z.object({ id: z.string(), orderNumber: z.string() })),
    })
    .nullable(),
});
export type ScanResolveDto = z.infer<typeof scanResolveDto>;

// ── Proof of hand-over ─────────────────────────────────────────────────────

export const SIGNATURE_MAX_BYTES = 300_000;
export const STOP_PHOTO_MAX_BYTES = 1_000_000;
export const MAX_STOP_PHOTOS = 3;

/** Base64 data URL of an image; the API checks the decoded size and the file's magic bytes. */
const dataUrl = (types: string, maxBytes: number) =>
  z
    .string()
    .max(Math.ceil((maxBytes * 4) / 3) + 64)
    .regex(new RegExp(`^data:image/(${types});base64,[A-Za-z0-9+/]+=*$`), 'Not a supported image');

export const signatureDataUrlSchema = dataUrl('png', SIGNATURE_MAX_BYTES);
export const stopPhotoDataUrlSchema = dataUrl('png|jpeg', STOP_PHOTO_MAX_BYTES);

export const stopPhotoDto = z.object({ id: z.string(), url: z.string() });
export type StopPhotoDto = z.infer<typeof stopPhotoDto>;
