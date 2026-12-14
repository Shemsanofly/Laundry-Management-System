/**
 * Audit log as operators read it. The platform log holds platform-level events (no workspace) and
 * everything an operator did. A workspace's own log is read through the workspace detail, and
 * that read is itself audited.
 */
import type { PlatformAuditEntryDto } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import { pageArgs, paginated } from '../../../lib/pagination.js';
import { prisma } from '../../../lib/prisma.js';

export const auditInclude = {
  actorUser: { select: { id: true, name: true } },
  platformUser: { select: { id: true, name: true } },
  tenant: { select: { id: true, name: true, slug: true } },
} satisfies Prisma.AuditLogInclude;
type AuditRow = Prisma.AuditLogGetPayload<{ include: typeof auditInclude }>;

export function auditEntryDto(a: AuditRow): PlatformAuditEntryDto {
  return {
    id: a.id.toString(),
    createdAt: a.createdAt.toISOString(),
    action: a.action,
    actorType: a.actorType,
    actor:
      a.actorType === 'PLATFORM_USER'
        ? (a.platformUser ?? null)
        : a.actorType === 'USER'
          ? (a.actorUser ?? null)
          : null,
    tenant: a.tenant ?? null,
    entityType: a.entityType,
    entityId: a.entityId,
    changes: a.changes,
    ip: a.ip,
  };
}

export interface AuditQuery {
  action?: string;
  operatorId?: string;
  tenantId?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

function dateRange(from?: string, to?: string): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
    ...(to ? { lt: new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86_400_000) } : {}),
  };
}

/** Platform audit log: entries without a workspace, or written by an operator. */
export async function listPlatformAudit(q: AuditQuery) {
  const where: Prisma.AuditLogWhereInput = {
    AND: [
      { OR: [{ tenantId: null }, { actorType: 'PLATFORM_USER' }] },
      q.action ? { action: { startsWith: q.action } } : {},
      q.operatorId ? { actorPlatformUserId: q.operatorId } : {},
      q.tenantId ? { tenantId: q.tenantId } : {},
      q.from || q.to ? { createdAt: dateRange(q.from, q.to) } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: auditInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    prisma.auditLog.count({ where }),
  ]);
  return paginated(rows.map(auditEntryDto), total, q.page, q.pageSize);
}

/** A workspace's audit log (everything with its tenant id). */
export async function listTenantAudit(
  tenantId: string,
  q: { action?: string; page: number; pageSize: number },
) {
  const where: Prisma.AuditLogWhereInput = {
    tenantId,
    ...(q.action ? { action: { startsWith: q.action } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: auditInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q.page, q.pageSize),
    }),
    prisma.auditLog.count({ where }),
  ]);
  return paginated(rows.map(auditEntryDto), total, q.page, q.pageSize);
}

/** Operators that appear as actors, for the filter of the platform audit log. */
export async function auditOperators() {
  const ops = await prisma.platformUser.findMany({
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  });
  return { data: ops };
}
