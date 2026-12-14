/**
 * Customer complaints: raised in the portal or recorded by staff, discussed in a message thread
 * (staff can add internal notes the customer never sees), resolved and closed by staff with
 * `complaints.approve`. Portal callers are always limited to their own organisation.
 */
import type {
  ComplaintDetailDto,
  ComplaintStatus,
  ComplaintSummaryDto,
  complaintCreateSchema,
  complaintMessageSchema,
  complaintResolveSchema,
  complaintUpdateSchema,
  portalComplaintCreateSchema,
} from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { auditByUser } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { usersWithPermission } from '../../lib/recipients.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { TenantDb, TenantTx } from '../../lib/tenant-db.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { realtime } from '../../realtime/realtime.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { portalChanged, portalUsersOf } from '../portal/portal-events.js';

const person = { select: { id: true, name: true } } as const;

const summaryInclude = {
  customer: { select: { id: true, code: true, name: true } },
  order: { select: { id: true, orderNumber: true } },
  invoice: { select: { id: true, invoiceNumber: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.ComplaintInclude;
type SummaryRow = Prisma.ComplaintGetPayload<{ include: typeof summaryInclude }>;

const detailInclude = {
  ...summaryInclude,
  messages: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ComplaintInclude;
type DetailRow = Prisma.ComplaintGetPayload<{ include: typeof detailInclude }>;

type Viewer = 'staff' | 'portal';

async function namesOf(db: TenantDb, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map<string, string>();
  const users = await db.user.findMany({ where: { id: { in: unique } }, select: person.select });
  return new Map(users.map((u) => [u.id, u.name]));
}

const nameRef = (names: Map<string, string>, id: string | null | undefined) =>
  id && names.has(id) ? { id, name: names.get(id)! } : null;

function toSummary(
  c: SummaryRow,
  names: Map<string, string>,
  viewer: Viewer,
  messageCount = c._count.messages,
): ComplaintSummaryDto {
  return {
    id: c.id,
    complaintNumber: c.complaintNumber,
    customer: c.customer,
    order: c.order,
    invoice: c.invoice,
    category: c.category,
    subject: c.subject,
    status: c.status,
    priority: c.priority,
    source: c.source,
    // The portal does not see who at the laundry handles the complaint.
    assignedTo: viewer === 'staff' ? nameRef(names, c.assignedToId) : null,
    messageCount,
    lastActivityAt: c.updatedAt.toISOString(),
    createdAt: c.createdAt.toISOString(),
  };
}

async function toDetail(db: TenantDb, c: DetailRow, viewer: Viewer): Promise<ComplaintDetailDto> {
  const messages = viewer === 'staff' ? c.messages : c.messages.filter((m) => !m.isInternal);
  const names = await namesOf(db, [
    c.assignedToId,
    c.raisedById,
    c.resolvedById,
    ...messages.map((m) => m.authorId),
  ]);
  return {
    ...toSummary(c, names, viewer, messages.length),
    description: c.description,
    // Staff names stay inside the laundry; the customer's own people are shown.
    raisedBy: viewer === 'staff' || c.source === 'PORTAL' ? nameRef(names, c.raisedById) : null,
    resolution: c.resolution,
    resolvedBy: viewer === 'staff' ? nameRef(names, c.resolvedById) : null,
    resolvedAt: c.resolvedAt?.toISOString() ?? null,
    closedAt: c.closedAt?.toISOString() ?? null,
    version: c.version,
    messages: messages.map((m) => ({
      id: m.id,
      body: m.body,
      fromCustomer: m.fromCustomer,
      isInternal: m.isInternal,
      author: viewer === 'staff' || m.fromCustomer ? nameRef(names, m.authorId) : null,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

/** Order and invoice references must belong to the complaint's customer. */
async function assertReferences(
  db: TenantDb | TenantTx,
  customerId: string,
  input: { orderId?: string | null; invoiceId?: string | null },
) {
  if (input.orderId) {
    const order = await db.laundryOrder.findFirst({
      where: { id: input.orderId, customerId },
      select: { id: true },
    });
    if (!order)
      throw badRequest('Order not found', [
        { path: 'orderId', message: 'Select one of your orders' },
      ]);
  }
  if (input.invoiceId) {
    const invoice = await db.invoice.findFirst({
      where: { id: input.invoiceId, customerId, status: { not: 'DRAFT' } },
      select: { id: true },
    });
    if (!invoice)
      throw badRequest('Invoice not found', [
        { path: 'invoiceId', message: 'Select one of your invoices' },
      ]);
  }
}

async function assertAssignee(auth: AuthContext, userId: string | null | undefined) {
  if (!userId) return;
  const user = await auth.db.user.findFirst({
    where: { id: userId, status: 'ACTIVE', deletedAt: null, role: { audience: 'STAFF' } },
    select: { id: true },
  });
  if (!user)
    throw badRequest('Assignee not found', [
      { path: 'assignedToId', message: 'Select an active staff member' },
    ]);
}

/** Active staff members a complaint can be assigned to. */
export async function listAssignees(auth: AuthContext) {
  const users = await auth.db.user.findMany({
    where: { status: 'ACTIVE', deletedAt: null, role: { audience: 'STAFF' } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
    take: 500,
  });
  return { data: users };
}

function versionConflict(): never {
  throw conflict(
    'Someone else changed this complaint. Reload it and try again.',
    'COMPLAINT_VERSION_CONFLICT',
  );
}

async function loadStaff(auth: AuthContext, id: string) {
  const c = await auth.db.complaint.findFirst({ where: { id }, include: detailInclude });
  if (!c) throw notFound('Complaint');
  return c;
}

async function loadPortal(auth: AuthContext, id: string) {
  const c = await auth.db.complaint.findFirst({
    where: { id, customerId: auth.customerId! },
    include: detailInclude,
  });
  if (!c) throw notFound('Complaint');
  return c;
}

/** Creates the complaint row with its number. Used by staff, the portal and delivery disputes. */
export async function insertComplaint(
  tx: TenantTx,
  auth: AuthContext,
  data: {
    customerId: string;
    orderId?: string | null;
    invoiceId?: string | null;
    category: Prisma.ComplaintCreateInput['category'];
    subject: string;
    description: string;
    priority?: Prisma.ComplaintCreateInput['priority'];
    source: 'PORTAL' | 'STAFF';
    assignedToId?: string | null;
  },
) {
  const complaintNumber = await nextDocumentNumber(tx, auth.tenantId, 'complaint', 'CMP');
  return tx.complaint.create({
    data: {
      tenantId: auth.tenantId,
      complaintNumber,
      customerId: data.customerId,
      orderId: data.orderId ?? null,
      invoiceId: data.invoiceId ?? null,
      category: data.category,
      subject: data.subject,
      description: data.description,
      priority: data.priority ?? 'NORMAL',
      source: data.source,
      raisedById: auth.userId,
      assignedToId: data.assignedToId ?? null,
    },
  });
}

/** Staff who should hear about customer activity on complaints. */
async function staffRecipients(tenantId: string, assignedToId: string | null) {
  if (assignedToId) return [assignedToId];
  return usersWithPermission(tenantId, 'complaints.edit');
}

export async function notifyNewPortalComplaint(
  tenantId: string,
  complaint: { id: string; complaintNumber: string; subject: string },
  customerName: string,
) {
  const params = {
    complaintNumber: complaint.complaintNumber,
    customer: customerName,
    subject: complaint.subject,
  };
  await notifyUsers({
    tenantId,
    userIds: await staffRecipients(tenantId, null),
    type: 'complaint.new',
    severity: 'warning',
    title: `New complaint ${params.complaintNumber} from ${params.customer}`,
    body: params.subject,
    link: `/complaints/${complaint.id}`,
    data: { params },
  });
}

function publish(auth: AuthContext, c: { id: string; customerId: string }) {
  realtime.toTenant(auth.tenantId, 'complaint:changed', { id: c.id });
  portalChanged(auth.tenantId, c.customerId, 'complaint', c.id);
}

// ── Staff ──────────────────────────────────────────────────────────────────

export interface ComplaintListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: ComplaintStatus | 'open';
  customerId?: string;
  category?: Prisma.ComplaintWhereInput['category'];
  assignedToId?: string;
}

export async function listComplaints(auth: AuthContext, q: ComplaintListQuery) {
  const where: Prisma.ComplaintWhereInput = {
    ...(q.status === 'open'
      ? { status: { in: ['OPEN', 'IN_PROGRESS'] } }
      : q.status
        ? { status: q.status }
        : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.category ? { category: q.category } : {}),
    ...(q.assignedToId ? { assignedToId: q.assignedToId } : {}),
    ...(q.search
      ? {
          OR: [
            { complaintNumber: { contains: q.search, mode: 'insensitive' } },
            { subject: { contains: q.search, mode: 'insensitive' } },
            { customer: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.complaint.findMany({
      where,
      include: summaryInclude,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.complaint.count({ where }),
  ]);
  const names = await namesOf(
    auth.db,
    rows.map((r) => r.assignedToId),
  );
  return paginated(
    rows.map((r) => toSummary(r, names, 'staff')),
    total,
    q.page,
    q.pageSize,
  );
}

export async function getComplaint(auth: AuthContext, id: string) {
  return toDetail(auth.db, await loadStaff(auth, id), 'staff');
}

export async function createComplaint(
  auth: AuthContext,
  input: z.output<typeof complaintCreateSchema>,
  meta: RequestMeta,
) {
  const customer = await auth.db.customer.findFirst({ where: { id: input.customerId } });
  if (!customer)
    throw badRequest('Customer not found', [{ path: 'customerId', message: 'Select a customer' }]);
  await assertReferences(auth.db, customer.id, input);
  await assertAssignee(auth, input.assignedToId);
  const created = await auth.db.$transaction(async (tx) => {
    const c = await insertComplaint(tx, auth, { ...input, source: 'STAFF' });
    await auditByUser(tx, auth, meta, 'complaint.created', 'complaint', c.id, {
      complaintNumber: c.complaintNumber,
      customerId: c.customerId,
      category: c.category,
    });
    return c;
  });
  publish(auth, created);
  if (created.assignedToId && created.assignedToId !== auth.userId) {
    const params = { complaintNumber: created.complaintNumber, subject: created.subject };
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: [created.assignedToId],
      type: 'complaint.assigned',
      title: `Complaint ${params.complaintNumber} assigned to you`,
      body: params.subject,
      link: `/complaints/${created.id}`,
      data: { params },
    });
  }
  return getComplaint(auth, created.id);
}

export async function updateComplaint(
  auth: AuthContext,
  id: string,
  input: z.output<typeof complaintUpdateSchema>,
  meta: RequestMeta,
) {
  const c = await loadStaff(auth, id);
  if (c.status === 'CLOSED' || c.status === 'RESOLVED') {
    throw conflict('Reopen the complaint before changing it', 'COMPLAINT_NOT_OPEN');
  }
  if (input.assignedToId !== undefined) await assertAssignee(auth, input.assignedToId);
  const data: Prisma.ComplaintUncheckedUpdateManyInput = {
    ...(input.status ? { status: input.status } : {}),
    ...(input.priority ? { priority: input.priority } : {}),
    ...(input.assignedToId !== undefined ? { assignedToId: input.assignedToId } : {}),
  };
  await auth.db.$transaction(async (tx) => {
    const res = await tx.complaint.updateMany({
      where: { id, version: input.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (res.count === 0) versionConflict();
    await auditByUser(tx, auth, meta, 'complaint.updated', 'complaint', id, {
      ...(input.status ? { status: { from: c.status, to: input.status } } : {}),
      ...(input.priority ? { priority: { from: c.priority, to: input.priority } } : {}),
      ...(input.assignedToId !== undefined
        ? { assignedToId: { from: c.assignedToId, to: input.assignedToId } }
        : {}),
    });
  });
  publish(auth, c);
  if (
    input.assignedToId &&
    input.assignedToId !== c.assignedToId &&
    input.assignedToId !== auth.userId
  ) {
    const params = { complaintNumber: c.complaintNumber, subject: c.subject };
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: [input.assignedToId],
      type: 'complaint.assigned',
      title: `Complaint ${params.complaintNumber} assigned to you`,
      body: params.subject,
      link: `/complaints/${id}`,
      data: { params },
    });
  }
  return getComplaint(auth, id);
}

export async function addStaffMessage(
  auth: AuthContext,
  id: string,
  input: z.output<typeof complaintMessageSchema>,
  meta: RequestMeta,
) {
  const c = await loadStaff(auth, id);
  if (c.status === 'CLOSED') throw conflict('This complaint is closed', 'COMPLAINT_CLOSED');
  await auth.db.$transaction(async (tx) => {
    await tx.complaintMessage.create({
      data: {
        tenantId: auth.tenantId,
        complaintId: id,
        authorId: auth.userId,
        fromCustomer: false,
        isInternal: input.isInternal,
        body: input.body,
      },
    });
    // A public reply on a new complaint means the laundry is working on it.
    await tx.complaint.update({
      where: { id },
      data: {
        ...(c.status === 'OPEN' && !input.isInternal ? { status: 'IN_PROGRESS' } : {}),
        version: { increment: 1 },
      },
    });
    await auditByUser(tx, auth, meta, 'complaint.message_added', 'complaint', id, {
      internal: input.isInternal,
    });
  });
  publish(auth, c);
  if (!input.isInternal) {
    const params = { complaintNumber: c.complaintNumber, excerpt: input.body.slice(0, 200) };
    await notifyUsers({
      tenantId: auth.tenantId,
      userIds: await portalUsersOf(auth.tenantId, c.customerId),
      type: 'complaint.reply',
      title: `New reply on complaint ${params.complaintNumber}`,
      body: params.excerpt,
      link: `/portal/complaints/${id}`,
      data: { params },
    });
  }
  return getComplaint(auth, id);
}

export async function resolveComplaint(
  auth: AuthContext,
  id: string,
  input: z.output<typeof complaintResolveSchema>,
  meta: RequestMeta,
) {
  const c = await loadStaff(auth, id);
  if (c.status === 'CLOSED' || c.status === 'RESOLVED')
    throw conflict('This complaint is already resolved', 'COMPLAINT_NOT_OPEN');
  await auth.db.$transaction(async (tx) => {
    const res = await tx.complaint.updateMany({
      where: { id, version: input.version },
      data: {
        status: 'RESOLVED',
        resolution: input.resolution,
        resolvedById: auth.userId,
        resolvedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict();
    await auditByUser(tx, auth, meta, 'complaint.resolved', 'complaint', id, {
      resolution: input.resolution,
    });
  });
  publish(auth, c);
  const params = {
    complaintNumber: c.complaintNumber,
    resolution: input.resolution.slice(0, 200),
  };
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds: await portalUsersOf(auth.tenantId, c.customerId),
    type: 'complaint.resolved',
    severity: 'success',
    title: `Complaint ${params.complaintNumber} resolved`,
    body: params.resolution,
    link: `/portal/complaints/${id}`,
    data: { params },
  });
  return getComplaint(auth, id);
}

export async function closeComplaint(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
) {
  const c = await loadStaff(auth, id);
  if (c.status === 'CLOSED') throw conflict('This complaint is already closed', 'COMPLAINT_CLOSED');
  if (c.status !== 'RESOLVED')
    throw conflict('Resolve the complaint before closing it', 'COMPLAINT_NOT_RESOLVED');
  await auth.db.$transaction(async (tx) => {
    const res = await tx.complaint.updateMany({
      where: { id, version },
      data: { status: 'CLOSED', closedAt: new Date(), version: { increment: 1 } },
    });
    if (res.count === 0) versionConflict();
    await auditByUser(tx, auth, meta, 'complaint.closed', 'complaint', id);
  });
  publish(auth, c);
  return getComplaint(auth, id);
}

export async function reopenComplaint(
  auth: AuthContext,
  id: string,
  version: number,
  meta: RequestMeta,
) {
  const c = await loadStaff(auth, id);
  if (c.status !== 'RESOLVED' && c.status !== 'CLOSED')
    throw conflict('This complaint is still open', 'COMPLAINT_ALREADY_OPEN');
  await auth.db.$transaction(async (tx) => {
    const res = await tx.complaint.updateMany({
      where: { id, version },
      data: {
        status: 'IN_PROGRESS',
        resolvedAt: null,
        resolvedById: null,
        closedAt: null,
        version: { increment: 1 },
      },
    });
    if (res.count === 0) versionConflict();
    await auditByUser(tx, auth, meta, 'complaint.reopened', 'complaint', id);
  });
  publish(auth, c);
  return getComplaint(auth, id);
}

// ── Portal ─────────────────────────────────────────────────────────────────

export async function portalListComplaints(
  auth: AuthContext,
  q: { page: number; pageSize: number; status?: ComplaintStatus | 'open' },
) {
  const where: Prisma.ComplaintWhereInput = {
    customerId: auth.customerId!,
    ...(q.status === 'open'
      ? { status: { in: ['OPEN', 'IN_PROGRESS'] } }
      : q.status
        ? { status: q.status }
        : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.complaint.findMany({
      where,
      include: {
        ...summaryInclude,
        _count: { select: { messages: { where: { isInternal: false } } } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.complaint.count({ where }),
  ]);
  return paginated(
    rows.map((r) => toSummary(r, new Map(), 'portal')),
    total,
    q.page,
    q.pageSize,
  );
}

export async function portalGetComplaint(auth: AuthContext, id: string) {
  return toDetail(auth.db, await loadPortal(auth, id), 'portal');
}

export async function portalCreateComplaint(
  auth: AuthContext,
  input: z.output<typeof portalComplaintCreateSchema>,
  meta: RequestMeta,
) {
  const customerId = auth.customerId!;
  await assertReferences(auth.db, customerId, input);
  const created = await auth.db.$transaction(async (tx) => {
    const c = await insertComplaint(tx, auth, { ...input, customerId, source: 'PORTAL' });
    await auditByUser(tx, auth, meta, 'complaint.created', 'complaint', c.id, {
      complaintNumber: c.complaintNumber,
      category: c.category,
      source: 'PORTAL',
    });
    return c;
  });
  publish(auth, created);
  const customer = await auth.db.customer.findFirst({
    where: { id: customerId },
    select: { name: true },
  });
  await notifyNewPortalComplaint(auth.tenantId, created, customer?.name ?? '');
  return portalGetComplaint(auth, created.id);
}

export async function portalAddMessage(
  auth: AuthContext,
  id: string,
  body: string,
  meta: RequestMeta,
) {
  const c = await loadPortal(auth, id);
  if (c.status === 'CLOSED') throw conflict('This complaint is closed', 'COMPLAINT_CLOSED');
  await auth.db.$transaction(async (tx) => {
    await tx.complaintMessage.create({
      data: {
        tenantId: auth.tenantId,
        complaintId: id,
        authorId: auth.userId,
        fromCustomer: true,
        isInternal: false,
        body,
      },
    });
    // A customer writing back on a resolved complaint reopens it.
    await tx.complaint.update({
      where: { id },
      data: {
        ...(c.status === 'RESOLVED'
          ? { status: 'IN_PROGRESS', resolvedAt: null, resolvedById: null }
          : {}),
        version: { increment: 1 },
      },
    });
    await auditByUser(tx, auth, meta, 'complaint.message_added', 'complaint', id, {
      fromCustomer: true,
    });
  });
  publish(auth, c);
  const params = {
    complaintNumber: c.complaintNumber,
    customer: c.customer.name,
    excerpt: body.slice(0, 200),
  };
  await notifyUsers({
    tenantId: auth.tenantId,
    userIds: await staffRecipients(auth.tenantId, c.assignedToId),
    type: 'complaint.customer_reply',
    title: `${params.customer} replied on complaint ${params.complaintNumber}`,
    body: params.excerpt,
    link: `/complaints/${id}`,
    data: { params },
  });
  return portalGetComplaint(auth, id);
}
