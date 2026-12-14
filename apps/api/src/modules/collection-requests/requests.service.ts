/**
 * Collection requests: a customer asks for a pickup in the portal; staff schedule it, which
 * creates the SCHEDULED_COLLECTION order in the same transaction, or decline it with a reason.
 */
import type {
  CollectionRequestDto,
  CollectionRequestStatus,
  collectionRequestCreateSchema,
  collectionRequestDeclineSchema,
  collectionRequestScheduleSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { formatDateOnly, parseDateOnly } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantDb } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { createOrder } from '../orders/orders.service.js';
import { portalChanged, portalUsersOf } from '../portal/portal-events.js';

const ref = { select: { id: true, code: true, name: true } } as const;

const requestInclude = {
  customer: ref,
  location: { select: { id: true, name: true, address: true } },
  order: { select: { id: true, orderNumber: true, status: true, collectionDate: true } },
  lines: { include: { linenCategory: ref }, orderBy: { linenCategory: { sortOrder: 'asc' } } },
} satisfies Prisma.CollectionRequestInclude;
type RequestRow = Prisma.CollectionRequestGetPayload<{ include: typeof requestInclude }>;

async function toDtos(
  db: TenantDb,
  rows: RequestRow[],
  viewer: 'staff' | 'portal',
): Promise<CollectionRequestDto[]> {
  const ids = [
    ...new Set(rows.flatMap((r) => [r.requestedById, r.handledById]).filter(Boolean)),
  ] as string[];
  const users = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  const person = (id: string | null) => (id && names.has(id) ? { id, name: names.get(id)! } : null);
  return rows.map((r) => ({
    id: r.id,
    requestNumber: r.requestNumber,
    customer: r.customer,
    location: r.location,
    requestedDate: formatDateOnly(r.requestedDate),
    timeWindow: r.timeWindow,
    isExpress: r.isExpress,
    notes: r.notes,
    status: r.status,
    declineReason: r.declineReason,
    order: r.order
      ? {
          id: r.order.id,
          orderNumber: r.order.orderNumber,
          status: r.order.status,
          collectionDate: r.order.collectionDate?.toISOString() ?? null,
        }
      : null,
    lines: r.lines.map((l) => ({ linenCategory: l.linenCategory, quantity: l.quantity })),
    estimatedPieces: r.lines.reduce((n, l) => n + l.quantity, 0),
    requestedBy: person(r.requestedById),
    // Staff names stay inside the laundry.
    handledBy: viewer === 'staff' ? person(r.handledById) : null,
    handledAt: r.handledAt?.toISOString() ?? null,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  }));
}

function publish(auth: AuthContext, r: { id: string; customerId: string }) {
  realtime.toTenant(auth.tenantId, 'request:changed', { id: r.id });
  portalChanged(auth.tenantId, r.customerId, 'request', r.id);
}

function versionConflict(): never {
  throw conflict(
    'Someone else changed this request. Reload it and try again.',
    'REQUEST_VERSION_CONFLICT',
  );
}

// ── Staff ──────────────────────────────────────────────────────────────────

export interface RequestListQuery {
  page: number;
  pageSize: number;
  status?: CollectionRequestStatus;
  customerId?: string;
  search?: string;
}

export async function listRequests(auth: AuthContext, q: RequestListQuery) {
  const where: Prisma.CollectionRequestWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.search
      ? {
          OR: [
            { requestNumber: { contains: q.search, mode: 'insensitive' } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.collectionRequest.findMany({
      where,
      include: requestInclude,
      // Pending requests first, soonest date first.
      orderBy: [{ status: 'asc' }, { requestedDate: 'asc' }, { createdAt: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.collectionRequest.count({ where }),
  ]);
  return paginated(await toDtos(auth.db, rows, 'staff'), total, q.page, q.pageSize);
}

async function loadStaff(auth: AuthContext, id: string) {
  const r = await auth.db.collectionRequest.findFirst({ where: { id }, include: requestInclude });
  if (!r) throw notFound('Collection request');
  return r;
}

export async function getRequest(auth: AuthContext, id: string) {
  return (await toDtos(auth.db, [await loadStaff(auth, id)], 'staff'))[0]!;
}

export async function scheduleRequest(
  auth: AuthContext,
  id: string,
  input: z.output<typeof collectionRequestScheduleSchema>,
  meta: RequestMeta,
) {
  const r = await loadStaff(auth, id);
  if (r.status !== 'REQUESTED')
    throw conflict('This request has already been handled', 'REQUEST_NOT_PENDING');
  const { version, ...orderInput } = input;
  const order = await createOrder(
    auth,
    {
      ...orderInput,
      customerId: r.customerId,
      locationId: orderInput.locationId === undefined ? r.locationId : orderInput.locationId,
      initialStatus: 'SCHEDULED_COLLECTION',
    },
    meta,
    async (tx, created) => {
      const res = await tx.collectionRequest.updateMany({
        where: { id, version, status: 'REQUESTED' },
        data: {
          status: 'SCHEDULED',
          orderId: created.id,
          handledById: auth.userId,
          handledAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (res.count === 0) versionConflict();
      await auditByUser(tx, auth, meta, 'collection_request.scheduled', 'collection_request', id, {
        requestNumber: r.requestNumber,
        orderNumber: created.orderNumber,
      });
    },
  );
  publish(auth, r);
  const params = {
    requestNumber: r.requestNumber,
    orderNumber: order.orderNumber,
    date: order.collectionDate
      ? order.collectionDate.slice(0, 10)
      : formatDateOnly(r.requestedDate),
  };
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds: await portalUsersOf(auth.tenantId, r.customerId),
    type: 'portal.request_scheduled',
    severity: 'success',
    title: `Collection ${params.requestNumber} scheduled`,
    body: `Your collection is booked as order ${params.orderNumber} for ${params.date}.`,
    link: `/portal/requests`,
    data: { params },
  });
  return getRequest(auth, id);
}

export async function declineRequest(
  auth: AuthContext,
  id: string,
  input: z.output<typeof collectionRequestDeclineSchema>,
  meta: RequestMeta,
) {
  const r = await loadStaff(auth, id);
  if (r.status !== 'REQUESTED')
    throw conflict('This request has already been handled', 'REQUEST_NOT_PENDING');
  await auth.db.$transaction(async (tx) => {
    const res = await tx.collectionRequest.updateMany({
      where: { id, version: input.version, status: 'REQUESTED' },
      data: {
        status: 'DECLINED',
        declineReason: input.reason,
        handledById: auth.userId,
        handledAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict();
    await auditByUser(tx, auth, meta, 'collection_request.declined', 'collection_request', id, {
      requestNumber: r.requestNumber,
      reason: input.reason,
    });
  });
  publish(auth, r);
  const params = { requestNumber: r.requestNumber, reason: input.reason };
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds: await portalUsersOf(auth.tenantId, r.customerId),
    type: 'portal.request_declined',
    severity: 'warning',
    title: `Collection ${params.requestNumber} declined`,
    body: params.reason,
    link: `/portal/requests`,
    data: { params },
  });
  return getRequest(auth, id);
}

// ── Portal ─────────────────────────────────────────────────────────────────

export async function portalListRequests(
  auth: AuthContext,
  q: { page: number; pageSize: number; status?: CollectionRequestStatus },
) {
  const where: Prisma.CollectionRequestWhereInput = {
    customerId: auth.customerId!,
    ...(q.status ? { status: q.status } : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.collectionRequest.findMany({
      where,
      include: requestInclude,
      orderBy: [{ requestedDate: 'desc' }, { createdAt: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.collectionRequest.count({ where }),
  ]);
  return paginated(await toDtos(auth.db, rows, 'portal'), total, q.page, q.pageSize);
}

async function loadPortal(auth: AuthContext, id: string) {
  const r = await auth.db.collectionRequest.findFirst({
    where: { id, customerId: auth.customerId! },
    include: requestInclude,
  });
  if (!r) throw notFound('Collection request');
  return r;
}

export async function portalGetRequest(auth: AuthContext, id: string) {
  return (await toDtos(auth.db, [await loadPortal(auth, id)], 'portal'))[0]!;
}

export async function portalCreateRequest(
  auth: AuthContext,
  input: z.output<typeof collectionRequestCreateSchema>,
  meta: RequestMeta,
  timeZone: string,
) {
  const customerId = auth.customerId!;
  const customer = await auth.db.customer.findFirst({ where: { id: customerId } });
  if (!customer?.isActive)
    throw conflict('Your account is not active. Contact the laundry.', 'CUSTOMER_INACTIVE');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  if (input.requestedDate < today)
    throw badRequest('Choose today or a later date', [
      { path: 'requestedDate', message: 'Choose today or a later date' },
    ]);
  if (input.locationId) {
    const location = await auth.db.customerLocation.findFirst({
      where: { id: input.locationId, customerId, isActive: true },
      select: { id: true },
    });
    if (!location)
      throw badRequest('Location not found', [
        { path: 'locationId', message: 'Select one of your locations' },
      ]);
  }
  const categoryIds = [...new Set(input.lines.map((l) => l.linenCategoryId))];
  if (categoryIds.length !== input.lines.length)
    throw badRequest('Each linen type can be listed once', [
      { path: 'lines', message: 'Each linen type can be listed once' },
    ]);
  if (categoryIds.length) {
    const found = await auth.db.linenCategory.count({
      where: { id: { in: categoryIds }, isActive: true },
    });
    if (found !== categoryIds.length)
      throw badRequest('Unknown linen type', [
        { path: 'lines', message: 'One of the linen types is not available' },
      ]);
  }
  const created = await auth.db.$transaction(async (tx) => {
    const requestNumber = await nextDocumentNumber(tx, auth.tenantId, 'collection_request', 'REQ');
    const r = await tx.collectionRequest.create({
      data: {
        tenantId: auth.tenantId,
        requestNumber,
        customerId,
        locationId: input.locationId ?? null,
        requestedDate: parseDateOnly(input.requestedDate),
        timeWindow: input.timeWindow,
        isExpress: input.isExpress,
        notes: input.notes ?? null,
        requestedById: auth.userId,
      },
    });
    if (input.lines.length) {
      await tx.collectionRequestLine.createMany({
        data: input.lines.map((l) => ({
          tenantId: auth.tenantId,
          requestId: r.id,
          linenCategoryId: l.linenCategoryId,
          quantity: l.quantity,
        })),
      });
    }
    await auditByUser(tx, auth, meta, 'collection_request.created', 'collection_request', r.id, {
      requestNumber,
      requestedDate: input.requestedDate,
    });
    return r;
  });
  publish(auth, created);
  const params = {
    requestNumber: created.requestNumber,
    customer: customer.name,
    date: input.requestedDate,
  };
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds: await usersWithPermission(auth.tenantId, 'orders.create'),
    type: 'collection.requested',
    title: `${params.customer} requested a collection for ${params.date}`,
    body: `Request ${params.requestNumber} is waiting to be scheduled.`,
    link: `/collection-requests`,
    data: { params },
  });
  return portalGetRequest(auth, created.id);
}

export async function portalCancelRequest(auth: AuthContext, id: string, meta: RequestMeta) {
  const r = await loadPortal(auth, id);
  if (r.status !== 'REQUESTED')
    throw conflict(
      'This request has already been handled. Contact the laundry to change it.',
      'REQUEST_NOT_PENDING',
    );
  await auth.db.$transaction(async (tx) => {
    const res = await tx.collectionRequest.updateMany({
      where: { id, status: 'REQUESTED' },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
    if (res.count === 0)
      throw conflict('This request has already been handled', 'REQUEST_NOT_PENDING');
    await auditByUser(tx, auth, meta, 'collection_request.cancelled', 'collection_request', id, {
      requestNumber: r.requestNumber,
    });
  });
  publish(auth, r);
  return portalGetRequest(auth, id);
}
