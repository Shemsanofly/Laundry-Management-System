/**
 * Support requests from workspaces to LinenFlow.
 *
 * Workspace side (/api/v1/support): any staff user may open a request and follow the ones they
 * opened; users with `settings.edit` see and answer every request of their workspace. Internal
 * operator notes are never sent to the workspace. Works while the subscription is inactive.
 *
 * Operator side (/api/platform/v1/support): every workspace's requests, replies, internal notes,
 * assignment and status. The workspace user who opened a request is notified in the app when an
 * operator replies or changes its status.
 */
import type {
  PlatformSupportMessageInput,
  PlatformSupportTicketDetailDto,
  PlatformSupportTicketDto,
  PlatformSupportUpdateInput,
  SupportCategory,
  SupportMessageDto,
  SupportPriority,
  SupportTicketCreateInput,
  SupportTicketDetailDto,
  SupportTicketDto,
  SupportTicketStatus,
} from '@linenflow/shared';
import type { Prisma, SupportMessage, SupportTicket } from '@prisma/client';
import { auditByUser } from '../../lib/audit.js';
import { AppError, conflict, notFound, validationError } from '../../lib/errors.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { pageArgs, paginated } from '../../lib/pagination.js';
import { prisma } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { notifyUsers } from '../notifications/notification.service.js';
import { iso, operatorAudit } from '../platform/common.js';
import type { PlatformAuthContext } from '../platform/platform-principal.js';

const CLOSED_STATUSES: SupportTicketStatus[] = ['RESOLVED', 'CLOSED'];

const versionConflict = () =>
  new AppError(
    409,
    'SUPPORT_VERSION_CONFLICT',
    'This request was changed by someone else. Reload it and try again.',
  );
const ticketClosed = () =>
  conflict('This request is closed. Open a new request instead.', 'SUPPORT_TICKET_CLOSED');

type TicketWithPeople = SupportTicket & {
  createdBy: { id: string; name: string; email: string } | null;
};

function ticketDto(t: TicketWithPeople): SupportTicketDto {
  return {
    id: t.id,
    ticketNumber: t.ticketNumber,
    subject: t.subject,
    category: t.category as SupportCategory,
    priority: t.priority as SupportPriority,
    status: t.status as SupportTicketStatus,
    createdBy: t.createdBy ? { id: t.createdBy.id, name: t.createdBy.name } : null,
    lastMessageAt: t.lastMessageAt.toISOString(),
    resolvedAt: iso(t.resolvedAt),
    createdAt: t.createdAt.toISOString(),
    version: t.version,
  };
}

/**
 * Messages with their authors. The workspace sees the names of its own people and "LinenFlow
 * support" for operators (no operator names), and never sees internal notes.
 */
async function messageDtos(
  messages: SupportMessage[],
  viewer: 'workspace' | 'operator',
): Promise<SupportMessageDto[]> {
  const visible = viewer === 'operator' ? messages : messages.filter((m) => !m.isInternal);
  const userIds = [...new Set(visible.map((m) => m.authorUserId).filter((x): x is string => !!x))];
  const opIds = [
    ...new Set(visible.map((m) => m.authorPlatformUserId).filter((x): x is string => !!x)),
  ];
  const [users, ops] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
    viewer === 'operator' && opIds.length
      ? prisma.platformUser.findMany({
          where: { id: { in: opIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const userNames = new Map(users.map((u) => [u.id, u.name]));
  const opNames = new Map(ops.map((u) => [u.id, u.name]));
  return visible.map((m) => {
    const fromSupport = !m.authorUserId;
    let author: { id: string; name: string } | null = null;
    if (m.authorUserId && userNames.has(m.authorUserId))
      author = { id: m.authorUserId, name: userNames.get(m.authorUserId)! };
    else if (viewer === 'operator' && m.authorPlatformUserId && opNames.has(m.authorPlatformUserId))
      author = { id: m.authorPlatformUserId, name: opNames.get(m.authorPlatformUserId)! };
    return {
      id: m.id,
      body: m.body,
      fromSupport,
      isInternal: viewer === 'operator' ? m.isInternal : false,
      author,
      createdAt: m.createdAt.toISOString(),
    };
  });
}

const people = {
  createdBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.SupportTicketInclude;

// ─── Workspace side ─────────────────────────────────────────────────────────

/** Requests the caller may see: their own, or all of the workspace with `settings.edit`. */
function visibleTo(auth: AuthContext): Prisma.SupportTicketWhereInput {
  return auth.permissions.has('settings.edit') ? {} : { createdById: auth.userId };
}

async function findForWorkspace(auth: AuthContext, id: string) {
  const t = await auth.db.supportTicket.findFirst({
    where: { id, ...visibleTo(auth) },
    include: people,
  });
  if (!t) throw notFound('Support request');
  return t;
}

export async function listWorkspaceTickets(
  auth: AuthContext,
  q: { status?: SupportTicketStatus | 'open'; page: number; pageSize: number },
) {
  const where: Prisma.SupportTicketWhereInput = {
    ...visibleTo(auth),
    ...(q.status === 'open'
      ? { status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER'] } }
      : q.status
        ? { status: q.status }
        : {}),
  };
  const [rows, total] = await Promise.all([
    auth.db.supportTicket.findMany({
      where,
      include: people,
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    auth.db.supportTicket.count({ where }),
  ]);
  return paginated(rows.map(ticketDto), total, q.page, q.pageSize);
}

export async function getWorkspaceTicket(
  auth: AuthContext,
  id: string,
): Promise<SupportTicketDetailDto> {
  const t = await findForWorkspace(auth, id);
  const messages = await auth.db.supportMessage.findMany({
    where: { ticketId: t.id, isInternal: false },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return { ...ticketDto(t), messages: await messageDtos(messages, 'workspace') };
}

export async function createWorkspaceTicket(
  auth: AuthContext,
  input: SupportTicketCreateInput,
  meta: RequestMeta,
): Promise<SupportTicketDetailDto> {
  const id = await auth.db.$transaction(async (tx) => {
    const ticketNumber = await nextDocumentNumber(tx, auth.tenantId, 'support_ticket', 'SUP');
    const now = new Date();
    const t = await tx.supportTicket.create({
      data: {
        tenantId: auth.tenantId,
        ticketNumber,
        subject: input.subject,
        category: input.category,
        priority: input.priority ?? 'NORMAL',
        createdById: auth.userId,
        lastMessageAt: now,
      },
    });
    await tx.supportMessage.create({
      data: {
        tenantId: auth.tenantId,
        ticketId: t.id,
        authorUserId: auth.userId,
        body: input.message,
      },
    });
    await auditByUser(tx, auth, meta, 'support.ticket_created', 'support_ticket', t.id, {
      ticketNumber,
      subject: input.subject,
      category: input.category,
      priority: input.priority ?? 'NORMAL',
    });
    return t.id;
  });
  return getWorkspaceTicket(auth, id);
}

export async function replyAsWorkspace(
  auth: AuthContext,
  id: string,
  body: string,
  meta: RequestMeta,
): Promise<SupportTicketDetailDto> {
  const t = await findForWorkspace(auth, id);
  if (t.status === 'CLOSED') throw ticketClosed();
  await auth.db.$transaction(async (tx) => {
    // A reply on a resolved request, or one waiting for the workspace, reopens it.
    const reopen = t.status === 'RESOLVED' || t.status === 'WAITING_ON_CUSTOMER';
    const { count } = await tx.supportTicket.updateMany({
      where: { id: t.id, version: t.version },
      data: {
        lastMessageAt: new Date(),
        version: { increment: 1 },
        ...(reopen ? { status: 'OPEN', resolvedAt: null } : {}),
      },
    });
    if (count !== 1) throw versionConflict();
    await tx.supportMessage.create({
      data: { tenantId: auth.tenantId, ticketId: t.id, authorUserId: auth.userId, body },
    });
    await auditByUser(tx, auth, meta, 'support.message_added', 'support_ticket', t.id, {
      ticketNumber: t.ticketNumber,
      ...(reopen ? { status: { from: t.status, to: 'OPEN' } } : {}),
    });
  });
  return getWorkspaceTicket(auth, id);
}

// ─── Operator side ──────────────────────────────────────────────────────────

const platformInclude = {
  ...people,
  tenant: { select: { id: true, name: true, slug: true } },
  assignedTo: { select: { id: true, name: true } },
} satisfies Prisma.SupportTicketInclude;
type PlatformTicketRow = Prisma.SupportTicketGetPayload<{ include: typeof platformInclude }>;

function platformTicketDto(t: PlatformTicketRow): PlatformSupportTicketDto {
  return {
    ...ticketDto(t),
    tenant: t.tenant,
    assignedTo: t.assignedTo,
    createdByEmail: t.createdBy?.email ?? null,
  };
}

export interface PlatformTicketQuery {
  status?: SupportTicketStatus | 'open';
  priority?: SupportPriority;
  category?: SupportCategory;
  assignedToId?: string;
  tenantId?: string;
  search?: string;
  page: number;
  pageSize: number;
}

export async function listPlatformTickets(q: PlatformTicketQuery) {
  const where: Prisma.SupportTicketWhereInput = {
    ...(q.status === 'open'
      ? { status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER'] } }
      : q.status
        ? { status: q.status }
        : {}),
    ...(q.priority ? { priority: q.priority } : {}),
    ...(q.category ? { category: q.category } : {}),
    ...(q.assignedToId === 'none'
      ? { assignedToId: null }
      : q.assignedToId
        ? { assignedToId: q.assignedToId }
        : {}),
    ...(q.tenantId ? { tenantId: q.tenantId } : {}),
    ...(q.search
      ? {
          OR: [
            { subject: { contains: q.search, mode: 'insensitive' } },
            { ticketNumber: { contains: q.search, mode: 'insensitive' } },
            { tenant: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.supportTicket.findMany({
      where,
      include: platformInclude,
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    prisma.supportTicket.count({ where }),
  ]);
  return paginated(rows.map(platformTicketDto), total, q.page, q.pageSize);
}

async function findPlatformTicket(id: string) {
  const t = await prisma.supportTicket.findUnique({ where: { id }, include: platformInclude });
  if (!t) throw notFound('Support request');
  return t;
}

export async function getPlatformTicket(id: string): Promise<PlatformSupportTicketDetailDto> {
  const t = await findPlatformTicket(id);
  const messages = await prisma.supportMessage.findMany({
    where: { tenantId: t.tenantId, ticketId: t.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return { ...platformTicketDto(t), messages: await messageDtos(messages, 'operator') };
}

/** Operators who can answer support requests (assignees). */
export async function supportAssignees() {
  const ops = await prisma.platformUser.findMany({
    where: { isActive: true, role: { in: ['SUPER_ADMIN', 'SUPPORT'] } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  return { data: ops };
}

function notifyCreator(
  t: PlatformTicketRow,
  kind: 'reply' | 'status',
  status?: SupportTicketStatus,
) {
  if (!t.createdById) return Promise.resolve();
  return notifyUsers({
    tenantId: t.tenantId,
    userIds: [t.createdById],
    type: kind === 'reply' ? 'support.reply' : 'support.status_changed',
    severity: kind === 'reply' ? 'info' : status === 'RESOLVED' ? 'success' : 'info',
    title:
      kind === 'reply'
        ? `LinenFlow support replied to ${t.ticketNumber}`
        : `Support request ${t.ticketNumber} is now ${status!.toLowerCase().replace(/_/g, ' ')}`,
    body: t.subject,
    link: `/support/${t.id}`,
    data: { ticketId: t.id },
    // `context` picks the translated title for the new status (title_resolved …).
    params: {
      ticket: t.ticketNumber,
      subject: t.subject,
      ...(status ? { status, context: status.toLowerCase() } : {}),
    },
  });
}

export async function operatorMessage(
  operator: PlatformAuthContext,
  id: string,
  input: PlatformSupportMessageInput,
  meta: RequestMeta,
): Promise<PlatformSupportTicketDetailDto> {
  const t = await findPlatformTicket(id);
  const internal = input.internal ?? false;
  if (!internal && t.status === 'CLOSED') throw ticketClosed();
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.supportTicket.updateMany({
      where: { id: t.id, version: t.version },
      data: {
        version: { increment: 1 },
        ...(internal ? {} : { lastMessageAt: new Date() }),
      },
    });
    if (count !== 1) throw versionConflict();
    await tx.supportMessage.create({
      data: {
        tenantId: t.tenantId,
        ticketId: t.id,
        authorPlatformUserId: operator.platformUserId,
        body: input.body,
        isInternal: internal,
      },
    });
    await operatorAudit(
      tx,
      operator,
      meta,
      internal ? 'platform.support.note_added' : 'platform.support.replied',
      {
        tenantId: t.tenantId,
        entityType: 'support_ticket',
        entityId: t.id,
        changes: { ticketNumber: t.ticketNumber },
      },
    );
  });
  if (!internal) await notifyCreator(t, 'reply');
  return getPlatformTicket(id);
}

export async function updatePlatformTicket(
  operator: PlatformAuthContext,
  id: string,
  input: PlatformSupportUpdateInput,
  meta: RequestMeta,
): Promise<PlatformSupportTicketDetailDto> {
  const t = await findPlatformTicket(id);
  if (input.assignedToId) {
    const assignee = await prisma.platformUser.findFirst({
      where: { id: input.assignedToId, isActive: true, role: { in: ['SUPER_ADMIN', 'SUPPORT'] } },
      select: { id: true },
    });
    if (!assignee)
      throw validationError([
        { path: 'assignedToId', message: 'Choose an active support operator' },
      ]);
  }
  const data: Prisma.SupportTicketUncheckedUpdateManyInput = { version: { increment: 1 } };
  const changes: Record<string, unknown> = { ticketNumber: t.ticketNumber };
  const statusChanged = input.status !== undefined && input.status !== t.status;
  if (statusChanged) {
    data.status = input.status;
    changes.status = { from: t.status, to: input.status };
    if (CLOSED_STATUSES.includes(input.status!)) data.resolvedAt = t.resolvedAt ?? new Date();
    else data.resolvedAt = null;
  }
  if (input.priority !== undefined && input.priority !== t.priority) {
    data.priority = input.priority;
    changes.priority = { from: t.priority, to: input.priority };
  }
  if (input.assignedToId !== undefined && input.assignedToId !== t.assignedToId) {
    data.assignedToId = input.assignedToId;
    changes.assignedToId = { from: t.assignedToId, to: input.assignedToId };
  }
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.supportTicket.updateMany({
      where: { id: t.id, version: input.version },
      data,
    });
    if (count !== 1) throw versionConflict();
    await operatorAudit(tx, operator, meta, 'platform.support.updated', {
      tenantId: t.tenantId,
      entityType: 'support_ticket',
      entityId: t.id,
      changes,
    });
  });
  if (statusChanged) await notifyCreator(t, 'status', input.status);
  return getPlatformTicket(id);
}
