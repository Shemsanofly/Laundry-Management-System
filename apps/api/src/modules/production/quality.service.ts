/** Quality control inspections: the checklist at QUALITY_CONTROL, rewash routing and release. */
import { randomUUID } from 'node:crypto';
import {
  QC_CHECKLIST,
  type InspectionResult,
  type OrderStatus,
  type QcCheckKey,
  type inspectionCreateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import { fileTypeFromBuffer } from 'file-type';
import type { z } from 'zod';
import { fileStorage } from '../../integrations/storage/storage.js';
import { auditByUser } from '../../lib/audit.js';
import { branchFilter } from '../../lib/branch-access.js';
import { sha256 } from '../../lib/crypto.js';
import { addDays, parseDateOnly } from '../../lib/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import { signedFileUrl } from '../../lib/signed-url.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { performTransition, publishOrderEffects } from '../orders/orders.service.js';
import { userNames, userRef } from './common.js';

export const PHOTO_ENTITY = 'quality_inspection';
const PHOTO_TYPES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS_PER_INSPECTION = 10;

const inspectionInclude = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      branchId: true,
      customer: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.QualityInspectionInclude;
type InspectionRow = Prisma.QualityInspectionGetPayload<{ include: typeof inspectionInclude }>;

function awaitingApproval(i: Pick<InspectionRow, 'result' | 'approvedAt'>) {
  return i.result === 'PASSED' && !i.approvedAt;
}

function toInspectionDto(
  i: InspectionRow,
  names: Map<string, string>,
  photos: { id: string; fileName: string; createdAt: Date }[],
) {
  const checklist = (i.checklist as { key: QcCheckKey; passed: boolean; note?: string | null }[])
    .filter((c) => (QC_CHECKLIST as readonly string[]).includes(c.key))
    .map((c) => ({ key: c.key, passed: c.passed, note: c.note ?? null }));
  return {
    id: i.id,
    order: { ...i.order, status: i.order.status as OrderStatus },
    result: i.result as InspectionResult,
    checklist,
    piecesInspected: i.piecesInspected,
    countMatches: i.countMatches,
    stainedPieces: i.stainedPieces,
    damagedPieces: i.damagedPieces,
    rewashPieces: i.rewashPieces,
    notes: i.notes,
    inspector: userRef(names, i.inspectorId),
    approvedBy: userRef(names, i.approvedById),
    approvedAt: i.approvedAt?.toISOString() ?? null,
    awaitingApproval: awaitingApproval(i),
    photos: photos.map((p) => ({
      id: p.id,
      fileName: p.fileName,
      url: signedFileUrl(p.id),
      createdAt: p.createdAt.toISOString(),
    })),
    createdAt: i.createdAt.toISOString(),
  };
}

async function photosFor(auth: AuthContext, ids: string[]) {
  if (!ids.length) return new Map<string, { id: string; fileName: string; createdAt: Date }[]>();
  const rows = await auth.db.attachment.findMany({
    where: { entityType: PHOTO_ENTITY, entityId: { in: ids } },
    select: { id: true, entityId: true, fileName: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  const map = new Map<string, { id: string; fileName: string; createdAt: Date }[]>();
  for (const r of rows) map.set(r.entityId, [...(map.get(r.entityId) ?? []), r]);
  return map;
}

async function findInspection(auth: AuthContext, id: string) {
  const i = await auth.db.qualityInspection.findFirst({
    where: { id, order: branchFilter(auth) },
    include: inspectionInclude,
  });
  if (!i) throw notFound('Inspection');
  return i;
}

export async function getInspection(auth: AuthContext, id: string) {
  const i = await findInspection(auth, id);
  const [names, photos] = await Promise.all([
    userNames(auth.db, [i.inspectorId, i.approvedById]),
    photosFor(auth, [i.id]),
  ]);
  return toInspectionDto(i, names, photos.get(i.id) ?? []);
}

export interface InspectionListQuery {
  orderId?: string;
  branchId?: string;
  result?: InspectionResult;
  awaitingApproval?: boolean;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export async function listInspections(auth: AuthContext, q: InspectionListQuery) {
  const and: Prisma.QualityInspectionWhereInput[] = [{ order: branchFilter(auth) }];
  if (q.orderId) and.push({ orderId: q.orderId });
  if (q.branchId) and.push({ order: { branchId: q.branchId } });
  if (q.result) and.push({ result: q.result });
  if (q.awaitingApproval === true) and.push({ result: 'PASSED', approvedAt: null });
  if (q.awaitingApproval === false) and.push({ NOT: { result: 'PASSED', approvedAt: null } });
  if (q.from) and.push({ createdAt: { gte: parseDateOnly(q.from) } });
  if (q.to) and.push({ createdAt: { lt: addDays(parseDateOnly(q.to), 1) } });
  const where = { AND: and };
  const [rows, total] = await Promise.all([
    auth.db.qualityInspection.findMany({
      where,
      include: inspectionInclude,
      orderBy: { createdAt: 'desc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.qualityInspection.count({ where }),
  ]);
  const [names, photos] = await Promise.all([
    userNames(
      auth.db,
      rows.flatMap((r) => [r.inspectorId, r.approvedById]),
    ),
    photosFor(
      auth,
      rows.map((r) => r.id),
    ),
  ]);
  return paginated(
    rows.map((r) => toInspectionDto(r, names, photos.get(r.id) ?? [])),
    total,
    q.page,
    q.pageSize,
  );
}

function piecesOf(i: {
  qtyReceived: number | null;
  qtyCollected: number | null;
  qtyExpected: number;
}) {
  return i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected;
}

export async function createInspection(
  auth: AuthContext,
  input: z.output<typeof inspectionCreateSchema>,
  meta: RequestMeta,
) {
  const order = await auth.db.laundryOrder.findFirst({
    where: { id: input.orderId, ...branchFilter(auth) },
    include: {
      items: { select: { id: true, qtyExpected: true, qtyCollected: true, qtyReceived: true } },
    },
  });
  if (!order) throw notFound('Order');
  if (order.status !== 'QUALITY_CONTROL') {
    throw conflict(`${order.orderNumber} is not at quality control`, 'ORDER_NOT_IN_QC');
  }
  const pending = await auth.db.qualityInspection.findFirst({
    where: { orderId: order.id, result: 'PASSED', approvedAt: null },
    select: { id: true },
  });
  if (pending) {
    throw conflict(
      `${order.orderNumber} already has a passed inspection waiting for approval`,
      'INSPECTION_PENDING',
    );
  }

  const items = new Map(order.items.map((i) => [i.id, piecesOf(i)]));
  const defectTotals = new Map<string, number>();
  input.defects.forEach((d, idx) => {
    const pieces = items.get(d.itemId);
    if (pieces === undefined) {
      throw badRequest('Defects must refer to items of this order', [
        { path: `defects.${idx}.itemId`, message: 'Not an item of this order' },
      ]);
    }
    const key = `${d.itemId}:${d.type}`;
    const total = (defectTotals.get(key) ?? 0) + d.quantity;
    if (total > pieces) {
      throw badRequest(`At most ${pieces} pieces of this item were received`, [
        { path: `defects.${idx}.quantity`, message: 'More than were received' },
      ]);
    }
    defectTotals.set(key, total);
  });

  const received = order.items.reduce((n, i) => n + piecesOf(i), 0);
  const countMatches =
    input.piecesInspected === null || input.piecesInspected === undefined
      ? null
      : input.piecesInspected === received;
  const releaseNow = input.result === 'PASSED' && auth.permissions.has('quality.approve');

  const { inspection, effects } = await auth.db.$transaction(async (tx) => {
    const now = new Date();
    const inspection = await tx.qualityInspection.create({
      data: {
        tenantId: auth.tenantId,
        orderId: order.id,
        result: input.result,
        checklist: input.checklist.map((c) => ({
          key: c.key,
          passed: c.passed,
          note: c.note ?? null,
        })),
        piecesInspected: input.piecesInspected ?? null,
        countMatches,
        stainedPieces: input.stainedPieces,
        damagedPieces: input.damagedPieces,
        rewashPieces: input.rewashPieces,
        notes: input.notes ?? null,
        inspectorId: auth.userId,
        ...(releaseNow ? { approvedById: auth.userId, approvedAt: now } : {}),
      },
    });
    for (const d of input.defects) {
      await tx.discrepancy.create({
        data: {
          tenantId: auth.tenantId,
          orderId: order.id,
          orderItemId: d.itemId,
          type: d.type,
          quantity: d.quantity,
          note: `Found at quality inspection`,
          reportedById: auth.userId,
        },
      });
    }
    let effects = null;
    if (input.result === 'FAILED') {
      effects = await performTransition(tx, auth, order, 'REWASH_REQUIRED', {
        note: `Failed quality inspection: ${input.rewashPieces} to rewash, ${input.damagedPieces} damaged`,
      });
    } else if (releaseNow) {
      effects = await performTransition(tx, auth, order, 'PACKING', {
        note: 'Passed quality inspection',
      });
    }
    await auditByUser(tx, auth, meta, 'inspection.recorded', 'order', order.id, {
      inspectionId: inspection.id,
      result: input.result,
      approved: releaseNow,
      rewashPieces: input.rewashPieces,
      damagedPieces: input.damagedPieces,
      stainedPieces: input.stainedPieces,
      defects: input.defects.length,
    });
    return { inspection, effects };
  });

  if (effects) await publishOrderEffects(auth, effects);
  if (input.defects.length) {
    const recipients = await usersWithPermission(
      auth.tenantId,
      'linen_tracking.approve',
      order.branchId,
    );
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: recipients.filter((id) => id !== auth.userId),
      type: 'quality.defects',
      severity: 'warning',
      title: `Defects found on ${order.orderNumber}`,
      body: `${input.defects.reduce((n, d) => n + d.quantity, 0)} damaged or stained piece(s) recorded at quality control.`,
      link: `/orders/${order.id}`,
      params: {
        order: order.orderNumber,
        count: input.defects.reduce((n, d) => n + d.quantity, 0),
      },
    });
  }
  if (input.result === 'PASSED' && !releaseNow) {
    const approvers = await usersWithPermission(auth.tenantId, 'quality.approve', order.branchId);
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: approvers.filter((id) => id !== auth.userId),
      type: 'quality.approval_required',
      severity: 'info',
      title: `${order.orderNumber} passed inspection`,
      body: 'Approve the inspection to release the order to packing.',
      link: `/production/quality/${inspection.id}`,
      params: { order: order.orderNumber },
    });
  }
  return getInspection(auth, inspection.id);
}

export async function approveInspection(auth: AuthContext, id: string, meta: RequestMeta) {
  const i = await findInspection(auth, id);
  if (i.result !== 'PASSED')
    throw conflict('Only passed inspections are approved', 'INVALID_STATE');
  if (i.approvedAt) throw conflict('This inspection is already approved', 'INVALID_STATE');
  const effects = await auth.db.$transaction(async (tx) => {
    const res = await tx.qualityInspection.updateMany({
      where: { id, approvedAt: null },
      data: { approvedById: auth.userId, approvedAt: new Date() },
    });
    if (res.count === 0) throw conflict('This inspection is already approved', 'INVALID_STATE');
    const order = await tx.laundryOrder.findFirstOrThrow({ where: { id: i.orderId } });
    if (order.status !== 'QUALITY_CONTROL') {
      throw conflict(`${order.orderNumber} is no longer at quality control`, 'ORDER_NOT_IN_QC');
    }
    const e = await performTransition(tx, auth, order, 'PACKING', {
      note: 'Quality inspection approved',
    });
    await auditByUser(tx, auth, meta, 'inspection.approved', 'order', order.id, {
      inspectionId: id,
    });
    return e;
  });
  await publishOrderEffects(auth, effects);
  return getInspection(auth, id);
}

export async function addInspectionPhoto(
  auth: AuthContext,
  id: string,
  file: Express.Multer.File | undefined,
  meta: RequestMeta,
) {
  const i = await findInspection(auth, id);
  if (!file) {
    throw badRequest('Choose a photo to upload', [{ path: 'file', message: 'A file is required' }]);
  }
  if (file.size > PHOTO_MAX_BYTES) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'Photos must be 5 MB or smaller');
  }
  // Trust the file's magic bytes, never the client-declared type or extension.
  const detected = await fileTypeFromBuffer(file.buffer);
  const ext = detected ? PHOTO_TYPES.get(detected.mime) : undefined;
  if (!detected || !ext) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Upload a PNG, JPEG or WebP image');
  }
  const existing = await auth.db.attachment.count({
    where: { entityType: PHOTO_ENTITY, entityId: i.id },
  });
  if (existing >= MAX_PHOTOS_PER_INSPECTION) {
    throw conflict(
      `An inspection can have at most ${MAX_PHOTOS_PER_INSPECTION} photos`,
      'TOO_MANY_PHOTOS',
    );
  }

  const key = `${auth.tenantId}/inspections/${randomUUID()}.${ext}`;
  await fileStorage().put(key, file.buffer);
  try {
    await auth.db.$transaction(async (tx) => {
      const a = await tx.attachment.create({
        data: {
          tenantId: auth.tenantId,
          entityType: PHOTO_ENTITY,
          entityId: i.id,
          fileName: file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 200) || `photo.${ext}`,
          mimeType: detected.mime,
          sizeBytes: file.size,
          storageKey: key,
          sha256: sha256(file.buffer),
          uploadedById: auth.userId,
        },
      });
      await auditByUser(tx, auth, meta, 'inspection.photo_added', 'order', i.orderId, {
        inspectionId: i.id,
        attachmentId: a.id,
        sizeBytes: file.size,
        mimeType: detected.mime,
      });
    });
  } catch (err) {
    await fileStorage().remove(key);
    throw err;
  }
  return getInspection(auth, id);
}
