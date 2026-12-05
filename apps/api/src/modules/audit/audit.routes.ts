import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { recordAudit } from '../../lib/audit.js';
import { pageArgs, paginated, paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import type { AuthContext } from '../../middleware/authenticate.js';

const filters = z.object({
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(40).optional(),
  actorUserId: z.string().trim().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const auditDto = z.object({
  id: z.string(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  actorType: z.string(),
  actor: z.object({ id: z.string(), name: z.string(), email: z.string() }).nullable(),
  changes: z.unknown().nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
  createdAt: z.string(),
});

function whereFor(f: z.output<typeof filters>): Prisma.AuditLogWhereInput {
  return {
    ...(f.action ? { action: { startsWith: f.action } } : {}),
    ...(f.entityType ? { entityType: f.entityType } : {}),
    ...(f.entityId ? { entityId: f.entityId } : {}),
    ...(f.actorUserId ? { actorUserId: f.actorUserId } : {}),
    ...(f.from || f.to
      ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } }
      : {}),
  };
}

async function query(
  auth: AuthContext,
  f: z.output<typeof filters>,
  page: number,
  pageSize: number,
) {
  const where = whereFor(f);
  const [rows, total] = await Promise.all([
    auth.db.auditLog.findMany({
      where,
      orderBy: { id: 'desc' },
      include: { actorUser: { select: { id: true, name: true, email: true } } },
      ...pageArgs(page, pageSize),
    }),
    auth.db.auditLog.count({ where }),
  ]);
  return {
    total,
    rows: rows.map((a) => ({
      id: a.id.toString(),
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      actorType: a.actorType,
      actor: a.actorUser,
      changes: a.changes ?? null,
      ip: a.ip,
      userAgent: a.userAgent,
      requestId: a.requestId,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

/** Neutralises spreadsheet formula injection and quotes CSV cells. */
export function csvCell(value: unknown): string {
  let s =
    value === null || value === undefined
      ? ''
      : typeof value === 'string'
        ? value
        : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const EXPORT_LIMIT = 10_000;

export const auditRouter = new ApiRouter('/audit-logs', 'Audit log')
  .route({
    method: 'get',
    path: '/',
    summary: 'Search the audit log',
    permission: 'audit_logs.view',
    query: filters.extend(paginationQuery),
    response: paginatedSchema(auditDto),
    handler: async ({ auth, query: q }) => {
      const { rows, total } = await query(auth, q, q.page, q.pageSize);
      return paginated(rows, total, q.page, q.pageSize);
    },
  })
  .route({
    method: 'get',
    path: '/export',
    summary: `Export the filtered audit log as CSV (max ${EXPORT_LIMIT} rows)`,
    permission: 'audit_logs.export',
    query: filters,
    handler: async ({ req, res, auth, query: q }) => {
      const { rows } = await query(auth, q, 1, EXPORT_LIMIT);
      await recordAudit(auth.db, {
        tenantId: auth.tenantId,
        actor: { type: 'USER', userId: auth.userId },
        action: 'audit_log.exported',
        changes: { rows: rows.length, filters: q },
        meta: requestMeta(req),
      });
      const header = [
        'id',
        'timestamp_utc',
        'action',
        'entity_type',
        'entity_id',
        'actor',
        'actor_email',
        'ip',
        'changes',
      ];
      const lines = rows.map((r) =>
        [
          r.id,
          r.createdAt,
          r.action,
          r.entityType,
          r.entityId,
          r.actor?.name ?? r.actorType,
          r.actor?.email,
          r.ip,
          r.changes,
        ]
          .map(csvCell)
          .join(','),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      res.send('﻿' + [header.join(','), ...lines].join('\r\n'));
    },
  });
