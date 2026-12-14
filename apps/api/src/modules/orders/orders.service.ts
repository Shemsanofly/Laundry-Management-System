import {
  CANCELLABLE_STATUSES,
  CHECKPOINT_REACHED,
  COUNT_REQUIRED_FOR,
  FREELY_CANCELLABLE_STATUSES,
  HOLDABLE_STATUSES,
  ITEM_EDITABLE_STATUSES,
  OPEN_STATUSES,
  ORDER_LANES,
  canTransition,
  type CountCheckpoint,
  type DiscrepancyType,
  type OrderStatus,
  type countCorrectionSchema,
  type discrepancyCreateSchema,
  type discrepancyResolveSchema,
  type orderCreateSchema,
  type orderItemsReplaceSchema,
  type orderTransitionSchema,
  type orderUpdateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { addDays, formatDateOnly, parseDateOnly, zonedMidnight } from '../../lib/dates.js';
import { dec, money, round2, weightOrNull } from '../../lib/money.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { publishPortalOrderChange } from '../portal/portal-events.js';
import { enqueueOrderStatusMessage } from '../messaging/messaging.service.js';
import { toBagDto } from '../scanning/bags.dto.js';
import { stopProofs, type StopProof } from '../scanning/proof.js';
import { resolvePriceList } from '../pricing/pricing.service.js';

// ── DTO mapping ────────────────────────────────────────────────────────────

const ref = { select: { id: true, code: true, name: true } } as const;

export const orderSummaryInclude = {
  customer: ref,
  branch: ref,
  location: { select: { id: true, name: true } },
  invoice: { select: { id: true, invoiceNumber: true } },
  items: { select: { qtyExpected: true, qtyCollected: true, qtyReceived: true } },
  _count: { select: { discrepancies: { where: { status: 'OPEN' } } } },
} satisfies Prisma.LaundryOrderInclude;
export type OrderSummaryRow = Prisma.LaundryOrderGetPayload<{
  include: typeof orderSummaryInclude;
}>;

/** Best known piece count: received, else collected, else declared. */
function pieces(
  items: { qtyExpected: number; qtyCollected: number | null; qtyReceived: number | null }[],
) {
  return items.reduce((n, i) => n + (i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected), 0);
}

export function isOverdue(o: { status: OrderStatus; dueAt: Date | null }, now = new Date()) {
  return !!o.dueAt && o.dueAt < now && OPEN_STATUSES.includes(o.status);
}

export function toOrderSummary(o: OrderSummaryRow) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    statusBeforeHold: o.statusBeforeHold,
    priority: o.priority,
    isExpress: o.isExpress,
    customer: o.customer,
    branch: o.branch,
    location: o.location,
    currency: o.currency,
    subtotal: money(o.subtotal),
    pieces: pieces(o.items),
    collectionDate: o.collectionDate?.toISOString() ?? null,
    dueAt: o.dueAt?.toISOString() ?? null,
    isOverdue: isOverdue(o),
    openDiscrepancies: o._count.discrepancies,
    invoice: o.invoice,
    version: o.version,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

const discrepancyInclude = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      customer: { select: { id: true, code: true, name: true } },
    },
  },
  item: {
    select: {
      id: true,
      service: { select: { name: true } },
      linenCategory: { select: { name: true } },
    },
  },
} satisfies Prisma.DiscrepancyInclude;
type DiscrepancyRow = Prisma.DiscrepancyGetPayload<{ include: typeof discrepancyInclude }>;

export function toDiscrepancyDto(d: DiscrepancyRow) {
  return {
    id: d.id,
    order: { id: d.order.id, orderNumber: d.order.orderNumber },
    customer: d.order.customer,
    item: d.item
      ? { id: d.item.id, label: `${d.item.linenCategory.name} · ${d.item.service.name}` }
      : null,
    checkpoint: d.checkpoint,
    type: d.type,
    quantity: d.quantity,
    isAutomatic: d.isAutomatic,
    status: d.status,
    note: d.note,
    resolution: d.resolution,
    resolvedAt: d.resolvedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  };
}

const detailInclude = {
  ...orderSummaryInclude,
  items: {
    include: { service: ref, linenCategory: ref },
    orderBy: { sortOrder: 'asc' },
  },
  history: {
    include: { actor: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  },
  discrepancies: { include: discrepancyInclude, orderBy: { createdAt: 'desc' } },
  stops: {
    include: {
      run: {
        select: {
          id: true,
          runNumber: true,
          status: true,
          scheduledDate: true,
          driver: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { run: { scheduledDate: 'asc' } },
  },
  bags: { orderBy: { sequence: 'asc' } },
} satisfies Prisma.LaundryOrderInclude;
type OrderDetailRow = Prisma.LaundryOrderGetPayload<{ include: typeof detailInclude }>;

function toOrderDetail(
  o: OrderDetailRow,
  priceList: { id: string; name: string } | null,
  proofs: Map<string, StopProof>,
) {
  return {
    ...toOrderSummary(o),
    customerReference: o.customerReference,
    notes: o.notes,
    priceList,
    receivedAt: o.receivedAt?.toISOString() ?? null,
    deliveredAt: o.deliveredAt?.toISOString() ?? null,
    completedAt: o.completedAt?.toISOString() ?? null,
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    cancelReason: o.cancelReason,
    items: o.items.map((i) => ({
      id: i.id,
      service: i.service,
      linenCategory: i.linenCategory,
      unit: i.unit,
      unitPrice: money(i.unitPrice),
      expressSurchargePct: money(i.expressSurchargePct),
      qtyExpected: i.qtyExpected,
      qtyCollected: i.qtyCollected,
      qtyReceived: i.qtyReceived,
      qtyDelivered: i.qtyDelivered,
      weightKg: weightOrNull(i.weightKg),
      lineTotal: money(i.lineTotal),
      notes: i.notes,
    })),
    history: o.history.map((h) => ({
      id: String(h.id),
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      note: h.note,
      actor: h.actor,
      createdAt: h.createdAt.toISOString(),
    })),
    discrepancies: o.discrepancies.map(toDiscrepancyDto),
    stops: o.stops.map((s) => ({
      id: s.id,
      runId: s.run.id,
      runNumber: s.run.runNumber,
      runStatus: s.run.status,
      type: s.type,
      status: s.status,
      scheduledDate: s.run.scheduledDate.toISOString().slice(0, 10),
      driver: s.run.driver,
      recipientName: s.recipientName,
      failureReason: s.failureReason,
      completedAt: s.completedAt?.toISOString() ?? null,
      signedAt: proofs.get(s.id)?.signedAt ?? null,
      signatureUrl: proofs.get(s.id)?.signatureUrl ?? null,
      photos: proofs.get(s.id)?.photos ?? [],
    })),
    bags: o.bags.map(toBagDto),
  };
}

// ── Access helpers ─────────────────────────────────────────────────────────

export function branchScope(auth: AuthContext): Prisma.LaundryOrderWhereInput {
  return auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
}

export function canUseBranch(auth: AuthContext, branchId: string) {
  return auth.allBranches || auth.branchIds.includes(branchId);
}

async function loadOrder(db: AuthContext['db'] | TenantTx, auth: AuthContext, id: string) {
  const o = await db.laundryOrder.findFirst({ where: { id, ...branchScope(auth) } });
  if (!o) throw notFound('Order');
  return o;
}

export async function getOrder(auth: AuthContext, id: string) {
  const o = await auth.db.laundryOrder.findFirst({
    where: { id, ...branchScope(auth) },
    include: detailInclude,
  });
  if (!o) throw notFound('Order');
  const priceList = o.priceListId
    ? await auth.db.priceList.findFirst({
        where: { id: o.priceListId },
        select: { id: true, name: true },
      })
    : null;
  return toOrderDetail(o, priceList, await stopProofs(auth.db, o.stops));
}

function versionConflict(): never {
  throw new AppError(
    409,
    'ORDER_VERSION_CONFLICT',
    'Someone else changed this order. Reload it and try again.',
  );
}

function stateConflict(current: OrderStatus): never {
  throw new AppError(
    409,
    'ORDER_STATE_CONFLICT',
    `This order has moved on and is now ${current}.`,
    [{ path: 'status', message: current }],
  );
}

// ── Listing ────────────────────────────────────────────────────────────────

export interface OrderListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: OrderStatus[];
  lane?: (typeof ORDER_LANES)[number]['key'];
  customerId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  overdue?: boolean;
  uninvoiced?: boolean;
  /** Due on this calendar day (YYYY-MM-DD) in the workspace timezone. */
  dueOn?: string;
  /** Only orders not waiting on a planned or in-progress run. */
  notOnRun?: boolean;
  sort: 'createdAt' | 'dueAt' | 'orderNumber';
  order: 'asc' | 'desc';
}

export function orderWhere(
  auth: AuthContext,
  q: Omit<OrderListQuery, 'page' | 'pageSize' | 'sort' | 'order' | 'dueOn'>,
  dueRange?: { gte: Date; lt: Date },
) {
  const statuses = new Set<OrderStatus>(q.status ?? []);
  if (q.lane) {
    const lane = ORDER_LANES.find((l) => l.key === q.lane)!;
    for (const s of lane.statuses) statuses.add(s);
  }
  // Each filter is its own AND term, so filters that touch the same column (status, dueAt)
  // narrow each other instead of overwriting one another.
  const and: Prisma.LaundryOrderWhereInput[] = [branchScope(auth)];
  if (statuses.size) and.push({ status: { in: [...statuses] } });
  if (q.customerId) and.push({ customerId: q.customerId });
  if (q.branchId) and.push({ branchId: q.branchId });
  if (q.from || q.to)
    and.push({
      createdAt: {
        ...(q.from ? { gte: new Date(q.from) } : {}),
        ...(q.to ? { lte: new Date(q.to) } : {}),
      },
    });
  if (q.overdue) and.push({ dueAt: { lt: new Date() }, status: { in: [...OPEN_STATUSES] } });
  if (dueRange) and.push({ dueAt: dueRange, status: { in: [...OPEN_STATUSES] } });
  if (q.uninvoiced) and.push({ invoiceId: null, status: { in: ['DELIVERED', 'COMPLETED'] } });
  if (q.notOnRun)
    and.push({
      stops: {
        none: { status: 'PENDING', run: { status: { in: ['PLANNED', 'IN_PROGRESS'] } } },
      },
    });
  if (q.search)
    and.push({
      OR: [
        { orderNumber: { contains: q.search, mode: 'insensitive' } },
        { customerReference: { contains: q.search, mode: 'insensitive' } },
        { customer: { name: { contains: q.search, mode: 'insensitive' } } },
        { customer: { code: { contains: q.search, mode: 'insensitive' } } },
      ],
    });
  const where: Prisma.LaundryOrderWhereInput = { AND: and };
  return where;
}

/** Start and end of a calendar day in the workspace timezone. */
async function dayRange(auth: AuthContext, day: string) {
  const s = await auth.db.tenantSettings.findFirst({ where: {}, select: { timezone: true } });
  const tz = s?.timezone ?? 'Africa/Dar_es_Salaam';
  return {
    gte: zonedMidnight(day, tz),
    lt: zonedMidnight(formatDateOnly(addDays(parseDateOnly(day), 1)), tz),
  };
}

export async function listOrders(auth: AuthContext, q: OrderListQuery) {
  const where = orderWhere(auth, q, q.dueOn ? await dayRange(auth, q.dueOn) : undefined);
  const orderBy: Prisma.LaundryOrderOrderByWithRelationInput[] =
    q.sort === 'dueAt'
      ? [{ dueAt: { sort: q.order, nulls: 'last' } }, { createdAt: 'desc' }]
      : [{ [q.sort]: q.order }];
  const [rows, total] = await Promise.all([
    auth.db.laundryOrder.findMany({
      where,
      include: orderSummaryInclude,
      orderBy,
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.laundryOrder.count({ where }),
  ]);
  return paginated(rows.map(toOrderSummary), total, q.page, q.pageSize);
}

const BOARD_LIMIT = 400;

/** Open orders for the production board, most urgent first. */
export async function boardOrders(auth: AuthContext, branchId?: string) {
  const where: Prisma.LaundryOrderWhereInput = {
    ...branchScope(auth),
    ...(branchId ? { branchId } : {}),
    status: { in: [...OPEN_STATUSES] },
  };
  // Items are loaded in one `orderId IN (…)` query: Prisma's nested include would send hundreds
  // of composite (tenantId, orderId) pairs, which is slow to plan on a full board.
  const { items: _items, ...withoutItems } = orderSummaryInclude;
  const [orders, total] = await Promise.all([
    auth.db.laundryOrder.findMany({
      where,
      include: withoutItems,
      orderBy: [
        { priority: 'desc' },
        { dueAt: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'asc' },
      ],
      take: BOARD_LIMIT,
    }),
    auth.db.laundryOrder.count({ where }),
  ]);
  const items = await auth.db.orderItem.findMany({
    where: { orderId: { in: orders.map((o) => o.id) } },
    select: { orderId: true, qtyExpected: true, qtyCollected: true, qtyReceived: true },
  });
  const byOrder = new Map<string, OrderSummaryRow['items']>();
  for (const { orderId, ...qty } of items) {
    const list = byOrder.get(orderId) ?? [];
    list.push(qty);
    byOrder.set(orderId, list);
  }
  const rows: OrderSummaryRow[] = orders.map((o) => ({ ...o, items: byOrder.get(o.id) ?? [] }));
  return { data: rows.map(toOrderSummary), truncated: total > rows.length };
}

// ── Pricing ────────────────────────────────────────────────────────────────

interface PricedItem {
  unit: 'PIECE' | 'KG';
  unitPrice: Prisma.Decimal.Value;
  expressSurchargePct: Prisma.Decimal.Value;
  qtyExpected: number;
  qtyCollected: number | null;
  qtyReceived: number | null;
  weightKg: Prisma.Decimal.Value | null;
  standardWeightKg?: Prisma.Decimal.Value | null;
}

/** Quantity billed for an item: pieces counted on receipt (or best known), or kilograms weighed. */
export function billableQuantity(i: PricedItem): Prisma.Decimal {
  if (i.unit === 'KG') {
    if (i.weightKg !== null) return dec(i.weightKg);
    // Estimate until the load is weighed; invoicing requires the real weight.
    const pcs = i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected;
    return i.standardWeightKg ? dec(i.standardWeightKg).times(pcs) : dec(0);
  }
  return dec(i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected);
}

export function effectiveUnitPrice(i: PricedItem, isExpress: boolean): Prisma.Decimal {
  const base = dec(i.unitPrice);
  return isExpress ? round2(base.times(dec(1).plus(dec(i.expressSurchargePct).div(100)))) : base;
}

export function lineTotal(i: PricedItem, isExpress: boolean): Prisma.Decimal {
  return round2(billableQuantity(i).times(effectiveUnitPrice(i, isExpress)));
}

/** Recomputes line totals and the order subtotal from the current counts and weights. */
async function recalculate(tx: TenantTx, orderId: string) {
  const order = await tx.laundryOrder.findFirstOrThrow({
    where: { id: orderId },
    include: { items: { include: { linenCategory: { select: { standardWeightKg: true } } } } },
  });
  let subtotal = dec(0);
  for (const item of order.items) {
    const total = lineTotal(
      { ...item, standardWeightKg: item.linenCategory.standardWeightKg },
      order.isExpress,
    );
    subtotal = subtotal.plus(total);
    if (!total.equals(item.lineTotal)) {
      await tx.orderItem.update({ where: { id: item.id }, data: { lineTotal: total } });
    }
  }
  await tx.laundryOrder.update({ where: { id: orderId }, data: { subtotal } });
}

async function priceItems(
  tx: TenantTx,
  priceListId: string,
  items: { serviceId: string; linenCategoryId: string }[],
) {
  const pairs = await tx.priceListItem.findMany({
    where: {
      priceListId,
      OR: items.map((i) => ({ serviceId: i.serviceId, linenCategoryId: i.linenCategoryId })),
    },
    include: { service: { select: { name: true } }, linenCategory: { select: { name: true } } },
  });
  const byPair = new Map(pairs.map((p) => [`${p.serviceId}:${p.linenCategoryId}`, p]));
  return items.map((i, index) => {
    const price = byPair.get(`${i.serviceId}:${i.linenCategoryId}`);
    if (!price) {
      throw new AppError(422, 'NO_PRICE', 'There is no price for one of the items', [
        { path: `items.${index}`, message: 'No price on the customer’s price list for this item' },
      ]);
    }
    return price;
  });
}

async function assertCatalog(
  tx: TenantTx,
  items: { serviceId: string; linenCategoryId: string }[],
) {
  const serviceIds = [...new Set(items.map((i) => i.serviceId))];
  const categoryIds = [...new Set(items.map((i) => i.linenCategoryId))];
  const [services, categories] = await Promise.all([
    tx.service.count({ where: { id: { in: serviceIds }, isActive: true } }),
    tx.linenCategory.count({ where: { id: { in: categoryIds }, isActive: true } }),
  ]);
  if (services !== serviceIds.length || categories !== categoryIds.length) {
    throw badRequest('One of the services or linen categories is unknown or inactive');
  }
}

// ── Side effects ───────────────────────────────────────────────────────────

interface Effects {
  orderId: string;
  orderNumber: string;
  branchId: string;
  status: OrderStatus;
  discrepancies: number;
}

/** Real-time board refresh and notifications. Runs after the transaction commits. */
export async function publishOrderEffects(auth: AuthContext, effects: Effects) {
  realtime.toTenant(auth.tenantId, 'order:changed', {
    id: effects.orderId,
    status: effects.status,
  });
  await publishPortalOrderChange(auth.tenantId, effects.orderId, effects.status);
  // SMS / WhatsApp to the customer's opted-in contacts (queued; never fails the change).
  await enqueueOrderStatusMessage(auth.tenantId, effects.orderId, effects.status);
  if (effects.discrepancies > 0) {
    const recipients = await usersWithPermission(
      auth.tenantId,
      'linen_tracking.approve',
      effects.branchId,
    );
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: recipients.filter((id) => id !== auth.userId),
      type: 'linen.discrepancy',
      severity: 'warning',
      title: `Count discrepancy on ${effects.orderNumber}`,
      body: `${effects.discrepancies} item line(s) did not match the previous count.`,
      link: `/orders/${effects.orderId}`,
      params: { order: effects.orderNumber, count: effects.discrepancies },
    });
  }
}

// ── Counts and reconciliation ──────────────────────────────────────────────

const COUNT_FIELD = {
  COLLECTED: 'qtyCollected',
  RECEIVED: 'qtyReceived',
  DELIVERED: 'qtyDelivered',
} as const satisfies Record<CountCheckpoint, string>;

type CountEntry = { itemId: string; quantity: number };
type WeightEntry = { itemId: string; weightKg: string };

function assertCompleteCounts(items: { id: string }[], counts: CountEntry[] | undefined) {
  const ids = new Set(items.map((i) => i.id));
  const given = new Set((counts ?? []).map((c) => c.itemId));
  if (
    !counts ||
    given.size !== counts.length ||
    given.size !== ids.size ||
    ![...given].every((g) => ids.has(g))
  ) {
    throw new AppError(422, 'COUNT_REQUIRED', 'Enter a count for every item on the order', [
      { path: 'counts', message: 'Every item needs exactly one count' },
    ]);
  }
}

function assertKnownItems(items: { id: string }[], entries: { itemId: string }[] | undefined) {
  const ids = new Set(items.map((i) => i.id));
  if (entries?.some((e) => !ids.has(e.itemId))) throw badRequest('Unknown order item');
}

/**
 * Writes counts for a checkpoint, appends count events and replaces the automatic discrepancies
 * they produce. Returns the number of item lines with a mismatch.
 */
async function applyCounts(
  tx: TenantTx,
  auth: AuthContext,
  orderId: string,
  checkpoint: CountCheckpoint,
  counts: CountEntry[],
  finalDelivery: boolean,
) {
  const items = await tx.orderItem.findMany({ where: { orderId } });
  const field = COUNT_FIELD[checkpoint];
  let mismatches = 0;
  for (const c of counts) {
    const item = items.find((i) => i.id === c.itemId)!;
    const previous = item[field];
    await tx.orderItem.update({ where: { id: item.id }, data: { [field]: c.quantity } });
    await tx.linenCountEvent.create({
      data: {
        tenantId: auth.tenantId,
        orderId,
        orderItemId: item.id,
        checkpoint,
        quantity: c.quantity,
        previousQuantity: previous,
        actorUserId: auth.userId,
      },
    });
    await tx.discrepancy.deleteMany({
      where: { orderItemId: item.id, checkpoint, isAutomatic: true, status: 'OPEN' },
    });
    const baseline =
      checkpoint === 'RECEIVED'
        ? item.qtyCollected
        : checkpoint === 'DELIVERED'
          ? item.qtyReceived
          : null;
    // A partial delivery is expected to be short; reconcile when delivery is final.
    if (baseline === null || (checkpoint === 'DELIVERED' && !finalDelivery)) continue;
    const delta = c.quantity - baseline;
    if (delta === 0) continue;
    mismatches += 1;
    await tx.discrepancy.create({
      data: {
        tenantId: auth.tenantId,
        orderId,
        orderItemId: item.id,
        checkpoint,
        type: delta < 0 ? 'SHORTAGE' : 'EXCESS',
        quantity: Math.abs(delta),
        isAutomatic: true,
        reportedById: auth.userId,
        note:
          checkpoint === 'RECEIVED'
            ? `Collected ${baseline}, received ${c.quantity}`
            : `Received ${baseline}, delivered ${c.quantity}`,
      },
    });
  }
  return mismatches;
}

async function applyWeights(tx: TenantTx, weights: WeightEntry[]) {
  for (const w of weights) {
    await tx.orderItem.update({ where: { id: w.itemId }, data: { weightKg: w.weightKg } });
  }
}

// ── Workflow ───────────────────────────────────────────────────────────────

export interface TransitionOptions {
  note?: string | null;
  counts?: CountEntry[];
  weights?: WeightEntry[];
}

type OrderRow = Prisma.LaundryOrderGetPayload<object>;

/**
 * Moves an order to `to` inside a transaction. Callers have already checked permissions; this
 * enforces the workflow table, optimistic locking, required counts and timestamps.
 */
export async function performTransition(
  tx: TenantTx,
  auth: AuthContext,
  order: OrderRow,
  to: OrderStatus,
  opts: TransitionOptions,
): Promise<Effects> {
  if (!canTransition(order.status, to)) {
    throw conflict(`An order cannot move from ${order.status} to ${to}`, 'INVALID_TRANSITION');
  }
  const items = await tx.orderItem.findMany({ where: { orderId: order.id }, select: { id: true } });
  let discrepancies = 0;
  const checkpoint = COUNT_REQUIRED_FOR[to];
  if (checkpoint) {
    assertCompleteCounts(items, opts.counts);
    discrepancies = await applyCounts(
      tx,
      auth,
      order.id,
      checkpoint,
      opts.counts!,
      to === 'DELIVERED',
    );
  } else if (opts.counts?.length) {
    throw badRequest('Counts are only recorded at collection, receipt and delivery');
  }
  if (opts.weights?.length) {
    assertKnownItems(items, opts.weights);
    await applyWeights(tx, opts.weights);
  }
  const now = new Date();
  const updated = await tx.laundryOrder.updateMany({
    where: { id: order.id, version: order.version },
    data: {
      status: to,
      version: { increment: 1 },
      ...(to === 'RECEIVED' ? { receivedAt: now } : {}),
      ...(to === 'DELIVERED' ? { deliveredAt: now } : {}),
      ...(to === 'COMPLETED' ? { completedAt: now } : {}),
    },
  });
  if (updated.count === 0) versionConflict();
  await tx.orderStatusHistory.create({
    data: {
      tenantId: auth.tenantId,
      orderId: order.id,
      fromStatus: order.status,
      toStatus: to,
      note: opts.note ?? null,
      actorUserId: auth.userId,
    },
  });
  if (checkpoint || opts.weights?.length) await recalculate(tx, order.id);
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    branchId: order.branchId,
    status: to,
    discrepancies,
  };
}

export async function transitionOrder(
  auth: AuthContext,
  id: string,
  input: z.output<typeof orderTransitionSchema>,
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (input.fromStatus !== undefined) {
    // Captured offline: valid as long as the order is still where the user saw it.
    if (order.status !== input.fromStatus) stateConflict(order.status);
  } else if (order.version !== input.version) versionConflict();
  if (COUNT_REQUIRED_FOR[input.to] && !auth.permissions.has('linen_tracking.create')) {
    throw forbidden('Recording linen counts requires linen tracking permission');
  }
  if (input.to === 'COMPLETED' && !order.invoiceId && !auth.permissions.has('orders.approve')) {
    throw forbidden('Completing an order that has not been invoiced requires approval rights');
  }
  const effects = await auth.db.$transaction(async (tx) => {
    const e = await performTransition(tx, auth, order, input.to, input);
    await auditByUser(tx, auth, meta, 'order.status_changed', 'order', id, {
      status: { from: order.status, to: input.to },
      ...(input.counts ? { counts: input.counts.length } : {}),
    });
    return e;
  });
  await publishOrderEffects(auth, effects);
  return getOrder(auth, id);
}

export async function holdOrder(
  auth: AuthContext,
  id: string,
  input: { version: number; reason: string },
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.version !== input.version) versionConflict();
  if (!HOLDABLE_STATUSES.includes(order.status)) {
    throw conflict('This order cannot be put on hold', 'INVALID_TRANSITION');
  }
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.laundryOrder.updateMany({
      where: { id, version: order.version },
      data: { status: 'ON_HOLD', statusBeforeHold: order.status, version: { increment: 1 } },
    });
    if (updated.count === 0) versionConflict();
    await tx.orderStatusHistory.create({
      data: {
        tenantId: auth.tenantId,
        orderId: id,
        fromStatus: order.status,
        toStatus: 'ON_HOLD',
        note: input.reason,
        actorUserId: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'order.held', 'order', id, { reason: input.reason });
  });
  await publishOrderEffects(auth, { ...order, orderId: id, status: 'ON_HOLD', discrepancies: 0 });
  return getOrder(auth, id);
}

export async function resumeOrder(
  auth: AuthContext,
  id: string,
  input: { version: number },
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.version !== input.version) versionConflict();
  if (order.status !== 'ON_HOLD' || !order.statusBeforeHold) {
    throw conflict('This order is not on hold', 'INVALID_TRANSITION');
  }
  const back = order.statusBeforeHold;
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.laundryOrder.updateMany({
      where: { id, version: order.version },
      data: { status: back, statusBeforeHold: null, version: { increment: 1 } },
    });
    if (updated.count === 0) versionConflict();
    await tx.orderStatusHistory.create({
      data: {
        tenantId: auth.tenantId,
        orderId: id,
        fromStatus: 'ON_HOLD',
        toStatus: back,
        actorUserId: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'order.resumed', 'order', id, { status: back });
  });
  await publishOrderEffects(auth, { ...order, orderId: id, status: back, discrepancies: 0 });
  return getOrder(auth, id);
}

export async function cancelOrder(
  auth: AuthContext,
  id: string,
  input: { version: number; reason: string },
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.version !== input.version) versionConflict();
  const effective = order.status === 'ON_HOLD' ? order.statusBeforeHold! : order.status;
  if (!CANCELLABLE_STATUSES.includes(effective)) {
    throw conflict('This order can no longer be cancelled', 'INVALID_TRANSITION');
  }
  if (!FREELY_CANCELLABLE_STATUSES.includes(effective) && !auth.permissions.has('orders.approve')) {
    throw forbidden('Cancelling an order after processing has started requires approval rights');
  }
  if (order.invoiceId) throw conflict('Remove the order from its invoice first', 'ORDER_INVOICED');
  const activeStops = await auth.db.deliveryStop.count({
    where: { orderId: id, status: 'PENDING', run: { status: { in: ['PLANNED', 'IN_PROGRESS'] } } },
  });
  if (activeStops > 0) {
    throw conflict('Remove the order from its delivery run first', 'ORDER_ON_RUN');
  }
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.laundryOrder.updateMany({
      where: { id, version: order.version },
      data: {
        status: 'CANCELLED',
        statusBeforeHold: null,
        cancelledAt: new Date(),
        cancelReason: input.reason,
        version: { increment: 1 },
      },
    });
    if (updated.count === 0) versionConflict();
    await tx.orderStatusHistory.create({
      data: {
        tenantId: auth.tenantId,
        orderId: id,
        fromStatus: order.status,
        toStatus: 'CANCELLED',
        note: input.reason,
        actorUserId: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'order.cancelled', 'order', id, {
      status: { from: order.status, to: 'CANCELLED' },
      reason: input.reason,
    });
  });
  await publishOrderEffects(auth, { ...order, orderId: id, status: 'CANCELLED', discrepancies: 0 });
  return getOrder(auth, id);
}

// ── Create, update, delete ─────────────────────────────────────────────────

const DEFAULT_TURNAROUND_HOURS = 48;

export async function createOrder(
  auth: AuthContext,
  input: z.output<typeof orderCreateSchema>,
  meta: RequestMeta,
  /** Runs inside the creating transaction (e.g. to mark a collection request scheduled). */
  inTransaction?: (tx: TenantTx, order: { id: string; orderNumber: string }) => Promise<void>,
) {
  if (input.initialStatus === 'RECEIVED' && !auth.permissions.has('linen_tracking.create')) {
    throw forbidden('Recording received counts requires linen tracking permission');
  }
  if (!canUseBranch(auth, input.branchId))
    throw forbidden('You cannot create orders for this branch');
  const [branch, customer, settings] = await Promise.all([
    auth.db.branch.findFirst({ where: { id: input.branchId, isActive: true } }),
    auth.db.customer.findFirst({ where: { id: input.customerId } }),
    auth.db.tenantSettings.findFirst({ where: {} }),
  ]);
  if (!branch) throw badRequest('Branch not found or inactive');
  if (!customer) throw badRequest('Customer not found');
  if (!customer.isActive) throw conflict('This customer is inactive', 'CUSTOMER_INACTIVE');
  if (input.locationId) {
    const location = await auth.db.customerLocation.findFirst({
      where: { id: input.locationId, customerId: customer.id, isActive: true },
    });
    if (!location) throw badRequest('Location not found for this customer');
  }

  const created = await auth.db.$transaction(async (tx) => {
    await assertCatalog(tx, input.items);
    const resolved = await resolvePriceList(tx, customer.id);
    if (!resolved?.list) {
      throw conflict(
        `No active price list applies to this customer (${customer.currency}). Add a default price list first.`,
        'NO_PRICE_LIST',
      );
    }
    const prices = await priceItems(tx, resolved.list.id, input.items);
    const contract = await tx.contract.findFirst({
      where: { customerId: customer.id, status: 'ACTIVE' },
      orderBy: { startDate: 'desc' },
      select: { turnaroundHours: true },
    });
    const now = new Date();
    const start =
      input.initialStatus === 'RECEIVED'
        ? now
        : input.collectionDate
          ? new Date(input.collectionDate)
          : now;
    const turnaround = contract?.turnaroundHours ?? DEFAULT_TURNAROUND_HOURS;
    const dueAt = input.dueAt
      ? new Date(input.dueAt)
      : new Date(start.getTime() + (input.isExpress ? turnaround / 2 : turnaround) * 3_600_000);

    const orderNumber = await nextDocumentNumber(
      tx,
      auth.tenantId,
      'order',
      settings?.orderPrefix ?? 'ORD',
    );
    const order = await tx.laundryOrder.create({
      data: {
        tenantId: auth.tenantId,
        branchId: branch.id,
        orderNumber,
        customerId: customer.id,
        locationId: input.locationId ?? null,
        priceListId: resolved.list.id,
        currency: resolved.list.currency,
        status: input.initialStatus,
        priority: input.priority,
        isExpress: input.isExpress,
        collectionDate: input.collectionDate ? new Date(input.collectionDate) : null,
        dueAt,
        receivedAt: input.initialStatus === 'RECEIVED' ? now : null,
        customerReference: input.customerReference ?? null,
        notes: input.notes ?? null,
        createdById: auth.userId,
      },
    });
    const received = input.initialStatus === 'RECEIVED';
    for (const [index, item] of input.items.entries()) {
      const price = prices[index]!;
      const created = await tx.orderItem.create({
        data: {
          tenantId: auth.tenantId,
          orderId: order.id,
          serviceId: item.serviceId,
          linenCategoryId: item.linenCategoryId,
          unit: price.unit,
          unitPrice: price.unitPrice,
          expressSurchargePct: price.expressSurchargePct,
          qtyExpected: item.qtyExpected,
          qtyReceived: received ? item.qtyExpected : null,
          weightKg: item.weightKg ?? null,
          notes: item.notes ?? null,
          sortOrder: index,
        },
      });
      if (received) {
        await tx.linenCountEvent.create({
          data: {
            tenantId: auth.tenantId,
            orderId: order.id,
            orderItemId: created.id,
            checkpoint: 'RECEIVED',
            quantity: item.qtyExpected,
            actorUserId: auth.userId,
          },
        });
      }
    }
    await tx.orderStatusHistory.create({
      data: {
        tenantId: auth.tenantId,
        orderId: order.id,
        fromStatus: null,
        toStatus: order.status,
        note: received ? 'Dropped off and counted at the counter' : null,
        actorUserId: auth.userId,
      },
    });
    await recalculate(tx, order.id);
    await auditByUser(tx, auth, meta, 'order.created', 'order', order.id, {
      orderNumber,
      customerId: customer.id,
      items: input.items.length,
      status: order.status,
    });
    if (inTransaction) await inTransaction(tx, order);
    return order;
  });
  await publishOrderEffects(auth, {
    orderId: created.id,
    orderNumber: created.orderNumber,
    branchId: created.branchId,
    status: created.status,
    discrepancies: 0,
  });
  return getOrder(auth, created.id);
}

export async function updateOrder(
  auth: AuthContext,
  id: string,
  input: z.output<typeof orderUpdateSchema>,
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.version !== input.version) versionConflict();
  if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
    throw conflict('Closed orders cannot be changed', 'ORDER_CLOSED');
  }
  if (input.isExpress !== undefined && input.isExpress !== order.isExpress && order.invoiceId) {
    throw conflict(
      'Remove the order from its invoice before changing express service',
      'ORDER_INVOICED',
    );
  }
  if (input.locationId) {
    const location = await auth.db.customerLocation.findFirst({
      where: { id: input.locationId, customerId: order.customerId },
    });
    if (!location) throw badRequest('Location not found for this customer');
  }
  const { version: _version, ...fields } = input;
  const data: Prisma.LaundryOrderUncheckedUpdateManyInput = {
    ...fields,
    collectionDate:
      fields.collectionDate === undefined
        ? undefined
        : fields.collectionDate
          ? new Date(fields.collectionDate)
          : null,
    dueAt: fields.dueAt === undefined ? undefined : fields.dueAt ? new Date(fields.dueAt) : null,
    version: { increment: 1 },
  };
  await auth.db.$transaction(async (tx) => {
    const updated = await tx.laundryOrder.updateMany({
      where: { id, version: order.version },
      data,
    });
    if (updated.count === 0) versionConflict();
    if (input.isExpress !== undefined && input.isExpress !== order.isExpress)
      await recalculate(tx, id);
    await auditByUser(tx, auth, meta, 'order.updated', 'order', id, {
      fields: Object.keys(fields),
    });
  });
  realtime.toTenant(auth.tenantId, 'order:changed', { id, status: order.status });
  return getOrder(auth, id);
}

export async function replaceItems(
  auth: AuthContext,
  id: string,
  input: z.output<typeof orderItemsReplaceSchema>,
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.version !== input.version) versionConflict();
  const effective = order.status === 'ON_HOLD' ? order.statusBeforeHold! : order.status;
  if (!ITEM_EDITABLE_STATUSES.includes(effective)) {
    throw conflict('Items cannot change once washing has started', 'ORDER_ITEMS_LOCKED');
  }
  await auth.db.$transaction(async (tx) => {
    const existing = await tx.orderItem.findMany({ where: { orderId: id } });
    const keep = new Set(input.items.filter((i) => i.id).map((i) => i.id!));
    if ([...keep].some((k) => !existing.some((e) => e.id === k)))
      throw badRequest('Unknown order item');
    const removed = existing.filter((e) => !keep.has(e.id));
    if (removed.some((r) => r.qtyCollected !== null || r.qtyReceived !== null)) {
      throw conflict(
        'Counted items cannot be removed; correct their counts instead',
        'ITEM_COUNTED',
      );
    }
    await assertCatalog(tx, input.items);
    const fresh = input.items.filter((i) => !i.id);
    const prices =
      fresh.length && order.priceListId ? await priceItems(tx, order.priceListId, fresh) : [];
    if (fresh.length && !order.priceListId)
      throw conflict('This order has no price list', 'NO_PRICE_LIST');
    if (removed.length)
      await tx.orderItem.deleteMany({ where: { id: { in: removed.map((r) => r.id) } } });
    let freshIndex = 0;
    for (const [index, item] of input.items.entries()) {
      if (item.id) {
        const before = existing.find((e) => e.id === item.id)!;
        if (
          before.serviceId !== item.serviceId ||
          before.linenCategoryId !== item.linenCategoryId
        ) {
          throw badRequest(
            'To change an item’s service or linen category, remove it and add a new one',
          );
        }
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            qtyExpected: item.qtyExpected,
            weightKg: item.weightKg ?? null,
            notes: item.notes ?? null,
            sortOrder: index,
          },
        });
      } else {
        const price = prices[freshIndex++]!;
        await tx.orderItem.create({
          data: {
            tenantId: auth.tenantId,
            orderId: id,
            serviceId: item.serviceId,
            linenCategoryId: item.linenCategoryId,
            unit: price.unit,
            unitPrice: price.unitPrice,
            expressSurchargePct: price.expressSurchargePct,
            qtyExpected: item.qtyExpected,
            weightKg: item.weightKg ?? null,
            notes: item.notes ?? null,
            sortOrder: index,
          },
        });
      }
    }
    const updated = await tx.laundryOrder.updateMany({
      where: { id, version: order.version },
      data: { version: { increment: 1 } },
    });
    if (updated.count === 0) versionConflict();
    await recalculate(tx, id);
    await auditByUser(tx, auth, meta, 'order.items_changed', 'order', id, {
      items: { from: existing.length, to: input.items.length },
    });
  });
  realtime.toTenant(auth.tenantId, 'order:changed', { id, status: order.status });
  return getOrder(auth, id);
}

export async function deleteOrder(auth: AuthContext, id: string, meta: RequestMeta) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.status !== 'SCHEDULED_COLLECTION' && order.status !== 'CANCELLED') {
    throw conflict('Only scheduled or cancelled orders can be deleted', 'ORDER_NOT_DELETABLE');
  }
  const stops = await auth.db.deliveryStop.count({ where: { orderId: id } });
  if (stops > 0 || order.invoiceId) {
    throw conflict(
      'This order is on a delivery run or invoice. Cancel it instead.',
      'ORDER_NOT_DELETABLE',
    );
  }
  await auth.db.$transaction(async (tx) => {
    await tx.laundryOrder.delete({ where: { id } });
    await auditByUser(tx, auth, meta, 'order.deleted', 'order', id, {
      orderNumber: order.orderNumber,
    });
  });
  realtime.toTenant(auth.tenantId, 'order:changed', { id, status: null });
}

// ── Count corrections and discrepancies ────────────────────────────────────

export async function correctCounts(
  auth: AuthContext,
  id: string,
  input: z.output<typeof countCorrectionSchema>,
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, id);
  if (order.version !== input.version) versionConflict();
  const effective = order.status === 'ON_HOLD' ? order.statusBeforeHold! : order.status;
  if (!CHECKPOINT_REACHED[input.checkpoint].includes(effective)) {
    throw conflict('This count has not been taken yet', 'CHECKPOINT_NOT_REACHED');
  }
  if (order.invoiceId) throw conflict('Remove the order from its invoice first', 'ORDER_INVOICED');
  const effects = await auth.db.$transaction(async (tx) => {
    const items = await tx.orderItem.findMany({ where: { orderId: id }, select: { id: true } });
    assertKnownItems(items, input.counts);
    assertKnownItems(items, input.weights);
    const final = input.checkpoint !== 'DELIVERED' || effective !== 'PARTIALLY_DELIVERED';
    const mismatches = await applyCounts(tx, auth, id, input.checkpoint, input.counts, final);
    if (input.weights?.length) await applyWeights(tx, input.weights);
    const bumped = await tx.laundryOrder.updateMany({
      where: { id, version: input.version },
      data: { version: { increment: 1 } },
    });
    if (bumped.count === 0) versionConflict();
    await recalculate(tx, id);
    await auditByUser(tx, auth, meta, 'order.counts_corrected', 'order', id, {
      checkpoint: input.checkpoint,
      counts: input.counts,
      reason: input.reason,
    });
    return { ...order, orderId: id, status: order.status, discrepancies: mismatches };
  });
  await publishOrderEffects(auth, effects);
  return getOrder(auth, id);
}

export async function reportDiscrepancy(
  auth: AuthContext,
  orderId: string,
  input: z.output<typeof discrepancyCreateSchema>,
  meta: RequestMeta,
) {
  const order = await loadOrder(auth.db, auth, orderId);
  const item = await auth.db.orderItem.findFirst({ where: { id: input.orderItemId, orderId } });
  if (!item) throw badRequest('Unknown order item');
  const known = item.qtyReceived ?? item.qtyCollected;
  if (known === null) throw conflict('Record the received count first', 'CHECKPOINT_NOT_REACHED');
  if (input.quantity > known) throw badRequest(`At most ${known} pieces were received`);
  await auth.db.$transaction(async (tx) => {
    const d = await tx.discrepancy.create({
      data: {
        tenantId: auth.tenantId,
        orderId,
        orderItemId: item.id,
        type: input.type,
        quantity: input.quantity,
        note: input.note ?? null,
        reportedById: auth.userId,
      },
    });
    await auditByUser(tx, auth, meta, 'discrepancy.reported', 'order', orderId, {
      discrepancyId: d.id,
      type: d.type,
      quantity: d.quantity,
    });
  });
  await publishOrderEffects(auth, {
    orderId,
    orderNumber: order.orderNumber,
    branchId: order.branchId,
    status: order.status,
    discrepancies: 1,
  });
  return getOrder(auth, orderId);
}

export async function listDiscrepancies(
  auth: AuthContext,
  q: {
    page: number;
    pageSize: number;
    status?: 'OPEN' | 'RESOLVED' | 'WRITTEN_OFF';
    type?: DiscrepancyType;
    customerId?: string;
    orderId?: string;
  },
) {
  const where: Prisma.DiscrepancyWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.orderId ? { orderId: q.orderId } : {}),
    order: { ...branchScope(auth), ...(q.customerId ? { customerId: q.customerId } : {}) },
  };
  const [rows, total] = await Promise.all([
    auth.db.discrepancy.findMany({
      where,
      include: discrepancyInclude,
      orderBy: { createdAt: 'desc' },
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.discrepancy.count({ where }),
  ]);
  return paginated(rows.map(toDiscrepancyDto), total, q.page, q.pageSize);
}

export async function resolveDiscrepancy(
  auth: AuthContext,
  id: string,
  input: z.output<typeof discrepancyResolveSchema>,
  meta: RequestMeta,
) {
  const d = await auth.db.discrepancy.findFirst({
    where: { id, order: branchScope(auth) },
    include: discrepancyInclude,
  });
  if (!d) throw notFound('Discrepancy');
  if (d.status !== 'OPEN')
    throw conflict('This discrepancy is already closed', 'DISCREPANCY_CLOSED');
  const updated = await auth.db.$transaction(async (tx) => {
    const u = await tx.discrepancy.update({
      where: { id },
      data: {
        status: input.status,
        resolution: input.resolution,
        resolvedById: auth.userId,
        resolvedAt: new Date(),
      },
      include: discrepancyInclude,
    });
    await auditByUser(tx, auth, meta, 'discrepancy.resolved', 'order', d.orderId, {
      discrepancyId: id,
      status: { from: 'OPEN', to: input.status },
    });
    return u;
  });
  return toDiscrepancyDto(updated);
}
