import {
  COUNT_REQUIRED_FOR,
  MAX_BAGS_PER_ORDER,
  ORDER_TRANSITIONS,
  SUGGESTED_CHECKPOINT,
  TERMINAL_STATUSES,
  type OrderStatus,
  type ScanEventDto,
  type ScanResolveDto,
  type orderBagCreateSchema,
  type orderBagUpdateSchema,
  type scanEventCreateSchema,
} from '@linenflow/shared';
import type { OrderBag, Prisma, ScanEvent } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser, diff } from '../../lib/audit.js';
import { branchFilter, canUseBranch } from '../../lib/branch-access.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { isUniqueViolation } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { branchScope, getOrder } from '../orders/orders.service.js';
import { toBagDto } from './bags.dto.js';

const ref = { select: { id: true, code: true, name: true } } as const;

/** Codes are printed in upper case; people may type them in lower case. */
export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

// ── Access ─────────────────────────────────────────────────────────────────

/**
 * Whether the caller may see an order through a scan. Office and floor staff need `orders.view`
 * for the order's branch; a driver (`logistics.view_assigned`) only orders on their own planned
 * or in-progress runs. Anything else reads as "not found".
 */
async function canSeeOrder(
  auth: AuthContext,
  order: { id: string; branchId: string },
): Promise<boolean> {
  if (auth.permissions.has('orders.view')) return canUseBranch(auth, order.branchId);
  if (auth.permissions.has('logistics.view_assigned')) {
    const stop = await auth.db.deliveryStop.findFirst({
      where: {
        orderId: order.id,
        run: { driverId: auth.userId, status: { in: ['PLANNED', 'IN_PROGRESS'] } },
      },
      select: { id: true },
    });
    return !!stop;
  }
  return false;
}

async function loadVisibleOrder(auth: AuthContext, orderId: string) {
  const order = await auth.db.laundryOrder.findFirst({ where: { id: orderId } });
  if (!order || !(await canSeeOrder(auth, order))) throw notFound('Order');
  return order;
}

type Target =
  | { kind: 'BAG'; bag: OrderBag; orderId: string; branchId: string }
  | { kind: 'ORDER'; orderId: string; branchId: string }
  | { kind: 'BATCH'; batchId: string; branchId: string };

/** Finds what a label code refers to, applying the caller's access rules. */
async function findTarget(auth: AuthContext, rawCode: string): Promise<Target> {
  const code = normalizeCode(rawCode);
  const bag = await auth.db.orderBag.findFirst({
    where: { code },
    include: { order: { select: { id: true, branchId: true } } },
  });
  if (bag) {
    if (!(await canSeeOrder(auth, bag.order))) throw notFound('Label');
    const { order, ...rest } = bag;
    return { kind: 'BAG', bag: rest, orderId: order.id, branchId: order.branchId };
  }
  const order = await auth.db.laundryOrder.findFirst({
    where: { orderNumber: code },
    select: { id: true, branchId: true },
  });
  if (order) {
    if (!(await canSeeOrder(auth, order))) throw notFound('Label');
    return { kind: 'ORDER', orderId: order.id, branchId: order.branchId };
  }
  if (auth.permissions.has('production.view')) {
    const batch = await auth.db.productionBatch.findFirst({
      where: { batchNumber: code, ...branchFilter(auth) },
      select: { id: true, branchId: true },
    });
    if (batch) return { kind: 'BATCH', batchId: batch.id, branchId: batch.branchId };
  }
  throw new AppError(404, 'LABEL_NOT_FOUND', 'No order, bag or batch has this code');
}

// ── Bags ───────────────────────────────────────────────────────────────────

async function loadOrderForEdit(auth: AuthContext, orderId: string) {
  const order = await auth.db.laundryOrder.findFirst({
    where: { id: orderId, ...branchScope(auth) },
  });
  if (!order) throw notFound('Order');
  if (TERMINAL_STATUSES.includes(order.status)) {
    throw conflict('This order is closed', 'ORDER_CLOSED');
  }
  return order;
}

function bagCode(orderNumber: string, sequence: number) {
  return `${orderNumber}-B${String(sequence).padStart(2, '0')}`;
}

export async function addBags(
  auth: AuthContext,
  orderId: string,
  input: z.output<typeof orderBagCreateSchema>,
  meta: RequestMeta,
) {
  const order = await loadOrderForEdit(auth, orderId);
  await auth.db.$transaction(async (tx) => {
    // Lock the order row so two people adding bags at once get distinct sequences.
    await tx.$queryRaw`SELECT id FROM "LaundryOrder" WHERE id = ${order.id} FOR UPDATE`;
    const last = await tx.orderBag.findFirst({
      where: { orderId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    const start = (last?.sequence ?? 0) + 1;
    if (start - 1 + input.count > MAX_BAGS_PER_ORDER) {
      throw conflict(`An order can have at most ${MAX_BAGS_PER_ORDER} bags`, 'TOO_MANY_BAGS');
    }
    for (let i = 0; i < input.count; i++) {
      await tx.orderBag.create({
        data: {
          tenantId: auth.tenantId,
          orderId,
          sequence: start + i,
          code: bagCode(order.orderNumber, start + i),
          label: input.label || null,
          pieceCount: input.pieceCount ?? null,
          createdById: auth.userId,
        },
      });
    }
    await auditByUser(tx, auth, meta, 'order.bags_added', 'order', orderId, {
      count: input.count,
      from: start,
    });
  });
  realtime.toTenant(auth.tenantId, 'order:changed', { id: orderId, status: order.status });
  return getOrder(auth, orderId);
}

async function loadBag(auth: AuthContext, orderId: string, bagId: string) {
  await loadOrderForEdit(auth, orderId);
  const bag = await auth.db.orderBag.findFirst({ where: { id: bagId, orderId } });
  if (!bag) throw notFound('Bag');
  return bag;
}

export async function updateBag(
  auth: AuthContext,
  orderId: string,
  bagId: string,
  input: z.output<typeof orderBagUpdateSchema>,
  meta: RequestMeta,
) {
  const bag = await loadBag(auth, orderId, bagId);
  const data: Prisma.OrderBagUpdateInput = {};
  if (input.label !== undefined) data.label = input.label;
  if (input.pieceCount !== undefined) data.pieceCount = input.pieceCount;
  await auth.db.$transaction(async (tx) => {
    await tx.orderBag.update({ where: { id: bag.id }, data });
    await auditByUser(tx, auth, meta, 'order.bag_updated', 'order', orderId, {
      bag: bag.code,
      ...diff({ label: bag.label, pieceCount: bag.pieceCount }, input, ['label', 'pieceCount']),
    });
  });
  return getOrder(auth, orderId);
}

export async function deleteBag(
  auth: AuthContext,
  orderId: string,
  bagId: string,
  meta: RequestMeta,
) {
  const bag = await loadBag(auth, orderId, bagId);
  const scans = await auth.db.scanEvent.count({ where: { entityType: 'BAG', entityId: bag.id } });
  if (scans > 0 || bag.lastScannedAt) {
    throw conflict('A bag that has been scanned keeps its history', 'BAG_SCANNED');
  }
  await auth.db.$transaction(async (tx) => {
    await tx.orderBag.delete({ where: { id: bag.id } });
    await auditByUser(tx, auth, meta, 'order.bag_removed', 'order', orderId, { bag: bag.code });
  });
  return getOrder(auth, orderId);
}

// ── Resolve ────────────────────────────────────────────────────────────────

/** Moves offered on the scan screen: the plain workflow steps that need no counts or forms. */
function scanMoves(auth: AuthContext, status: OrderStatus, invoiced: boolean) {
  if (!auth.permissions.has('orders.edit')) return { next: [], counts: [] };
  const next: OrderStatus[] = [];
  const counts: OrderStatus[] = [];
  for (const to of ORDER_TRANSITIONS[status]) {
    if (to === 'COMPLETED' && !invoiced && !auth.permissions.has('orders.approve')) continue;
    if (COUNT_REQUIRED_FOR[to]) counts.push(to);
    else next.push(to);
  }
  return { next, counts };
}

export async function resolveCode(auth: AuthContext, code: string): Promise<ScanResolveDto> {
  const target = await findTarget(auth, code);
  if (target.kind === 'BATCH') {
    const b = await auth.db.productionBatch.findFirst({
      where: { id: target.batchId },
      include: {
        machine: ref,
        orders: { include: { order: { select: { id: true, orderNumber: true } } } },
      },
    });
    if (!b) throw notFound('Batch');
    return {
      kind: 'BATCH',
      code: b.batchNumber,
      order: null,
      bag: null,
      batch: {
        id: b.id,
        batchNumber: b.batchNumber,
        stage: b.stage,
        status: b.status,
        machine: b.machine,
        orders: b.orders.map((o) => o.order),
      },
    };
  }
  const o = await auth.db.laundryOrder.findFirst({
    where: { id: target.orderId },
    include: {
      customer: ref,
      branch: ref,
      items: {
        include: { service: { select: { name: true } }, linenCategory: { select: { name: true } } },
        orderBy: { sortOrder: 'asc' },
      },
      bags: { orderBy: { sequence: 'asc' } },
    },
  });
  if (!o) throw notFound('Order');
  const moves = scanMoves(auth, o.status, !!o.invoiceId);
  return {
    kind: target.kind,
    code: target.kind === 'BAG' ? target.bag.code : o.orderNumber,
    bag: target.kind === 'BAG' ? toBagDto(target.bag) : null,
    batch: null,
    order: {
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      version: o.version,
      customer: o.customer,
      branch: o.branch,
      dueAt: o.dueAt?.toISOString() ?? null,
      isExpress: o.isExpress,
      items: o.items.map((i) => ({
        id: i.id,
        label: `${i.linenCategory.name} · ${i.service.name}`,
        unit: i.unit,
        qtyExpected: i.qtyExpected,
        qtyCollected: i.qtyCollected,
        qtyReceived: i.qtyReceived,
        qtyDelivered: i.qtyDelivered,
      })),
      bags: o.bags.map(toBagDto),
      nextStatuses: moves.next,
      countStatuses: moves.counts,
      suggestedCheckpoint: SUGGESTED_CHECKPOINT[o.status] ?? null,
      canScan: auth.permissions.has('linen_tracking.create'),
    },
  };
}

// ── Scan events ────────────────────────────────────────────────────────────

const MAX_SCAN_AGE_MS = 7 * 86_400_000;

async function toScanDtos(auth: AuthContext, events: ScanEvent[]): Promise<ScanEventDto[]> {
  const userIds = [...new Set(events.map((e) => e.scannedById))];
  const bagIds = [...new Set(events.filter((e) => e.entityType === 'BAG').map((e) => e.entityId))];
  const [users, bags] = await Promise.all([
    userIds.length
      ? auth.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
    bagIds.length
      ? auth.db.orderBag.findMany({
          where: { id: { in: bagIds } },
          select: { id: true, code: true, sequence: true },
        })
      : [],
  ]);
  return events.map((e) => ({
    id: String(e.id),
    entityType: e.entityType,
    code: e.code,
    checkpoint: e.checkpoint,
    scannedAt: e.scannedAt.toISOString(),
    receivedAt: e.receivedAt.toISOString(),
    scannedBy: users.find((u) => u.id === e.scannedById) ?? null,
    bag: e.entityType === 'BAG' ? (bags.find((b) => b.id === e.entityId) ?? null) : null,
  }));
}

export async function recordScan(
  auth: AuthContext,
  input: z.output<typeof scanEventCreateSchema>,
): Promise<ScanEventDto> {
  // A replayed offline scan: return what was stored the first time.
  const existing = await auth.db.scanEvent.findFirst({
    where: { clientEventId: input.clientEventId },
  });
  if (existing) {
    if (existing.scannedById !== auth.userId) {
      throw conflict('This scan id was already used', 'SCAN_ID_TAKEN');
    }
    return (await toScanDtos(auth, [existing]))[0]!;
  }
  const now = Date.now();
  const at = Date.parse(input.scannedAt);
  if (at < now - MAX_SCAN_AGE_MS) {
    throw new AppError(422, 'SCAN_TOO_OLD', 'Scans older than 7 days cannot be recorded');
  }
  const scannedAt = new Date(Math.min(at, now));
  const target = await findTarget(auth, input.code);
  const entity =
    target.kind === 'BAG'
      ? { entityType: 'BAG' as const, entityId: target.bag.id, orderId: target.orderId }
      : target.kind === 'ORDER'
        ? { entityType: 'ORDER' as const, entityId: target.orderId, orderId: target.orderId }
        : { entityType: 'BATCH' as const, entityId: target.batchId, orderId: null };

  let event: ScanEvent;
  try {
    event = await auth.db.$transaction(async (tx) => {
      const e = await tx.scanEvent.create({
        data: {
          tenantId: auth.tenantId,
          ...entity,
          code: normalizeCode(input.code),
          checkpoint: input.checkpoint,
          branchId: target.branchId,
          scannedById: auth.userId,
          scannedAt,
          clientEventId: input.clientEventId,
        },
      });
      if (target.kind === 'BAG') {
        // Scans can arrive out of order (offline phones); the bag shows the latest one.
        await tx.orderBag.updateMany({
          where: {
            id: target.bag.id,
            OR: [{ lastScannedAt: null }, { lastScannedAt: { lte: scannedAt } }],
          },
          data: { lastCheckpoint: input.checkpoint, lastScannedAt: scannedAt },
        });
      }
      return e;
    });
  } catch (err) {
    if (!isUniqueViolation(err, 'clientEventId')) throw err;
    const again = await auth.db.scanEvent.findFirst({
      where: { clientEventId: input.clientEventId },
    });
    if (!again) throw err;
    event = again;
  }
  if (entity.orderId) {
    realtime.toTenant(auth.tenantId, 'order:changed', { id: entity.orderId });
  }
  return (await toScanDtos(auth, [event]))[0]!;
}

export async function orderScans(auth: AuthContext, orderId: string) {
  await loadVisibleOrder(auth, orderId);
  const events = await auth.db.scanEvent.findMany({
    where: { orderId },
    orderBy: { scannedAt: 'desc' },
    take: 500,
  });
  return { data: await toScanDtos(auth, events) };
}
