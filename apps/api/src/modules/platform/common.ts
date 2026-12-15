/**
 * Helpers shared by the platform console modules: audit entries written by operators, small DTO
 * mappers and the "current subscription" query.
 */
import type { AuditAction, AuditEntityType } from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { recordAudit, type AuditWriter } from '../../lib/audit.js';
import { prisma } from '../../lib/prisma.js';
import type { RequestMeta } from '../../lib/request-meta.js';
import type { PlatformAuthContext } from './platform-principal.js';

/** Audit entry written by a signed-in operator. `tenantId` is the workspace the action concerns. */
export function operatorAudit(
  db: AuditWriter,
  operator: Pick<PlatformAuthContext, 'platformUserId'>,
  meta: RequestMeta,
  action: AuditAction,
  entry: {
    tenantId?: string | null;
    entityType?: AuditEntityType;
    entityId?: string;
    changes?: Record<string, unknown> | null;
  } = {},
): Promise<void> {
  return recordAudit(db, {
    tenantId: entry.tenantId ?? null,
    actor: { type: 'PLATFORM_USER', platformUserId: operator.platformUserId },
    action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    changes: entry.changes ?? null,
    meta,
  });
}

/** A repeat of the same aggregate read by the same operator within this window is not recorded again. */
export const AGGREGATE_READ_WINDOW_MS = 10 * 60 * 1000;

/**
 * Records that an operator read figures spanning many workspaces (platform totals, usage per
 * workspace, revenue). The console refetches a page when its window regains focus, so the same
 * read (same action and parameters) by the same operator is recorded once per window.
 */
export async function auditAggregateRead(
  operator: Pick<PlatformAuthContext, 'platformUserId'>,
  meta: RequestMeta,
  action: AuditAction,
  params: Record<string, unknown>,
): Promise<void> {
  const changes = JSON.parse(JSON.stringify(params)) as Prisma.InputJsonObject;
  const recent = await prisma.auditLog.findFirst({
    where: {
      actorPlatformUserId: operator.platformUserId,
      action,
      createdAt: { gte: new Date(Date.now() - AGGREGATE_READ_WINDOW_MS) },
      changes: { equals: changes },
    },
    select: { id: true },
  });
  if (recent) return;
  await operatorAudit(prisma, operator, meta, action, { changes });
}

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export const personRef = (p: { id: string; name: string } | null | undefined) =>
  p ? { id: p.id, name: p.name } : null;

/** `id` path parameter of platform routes. */
export const platformIdParams = z.object({ id: z.string().min(1).max(40) });

/** Escapes LIKE wildcards in user search input. */
export function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * A timestamp for raw SQL. Prisma stores DateTime as `timestamp(3)` holding UTC wall time, so a
 * value is passed as UTC text and cast, independent of the session time zone.
 */
export function sqlTimestamp(d: Date): Prisma.Sql {
  return Prisma.sql`${d.toISOString().slice(0, 23).replace('T', ' ')}::timestamp`;
}

/** Id of each workspace's current subscription (its newest one). */
export const CURRENT_SUBSCRIPTIONS_CTE = Prisma.sql`
  SELECT DISTINCT ON (s."tenantId") s."tenantId", s.id, s.status, s."planId", s."trialEndsAt",
         s."currentPeriodEnd"
  FROM "Subscription" s
  ORDER BY s."tenantId", s."createdAt" DESC, s.id DESC`;

/** Start of the UTC month `months` before the month of `at` (0 = this month). */
export function monthStart(at: Date, monthsBack = 0): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - monthsBack, 1));
}

/** `YYYY-MM` keys from `from` to `to` (inclusive, UTC months). */
export function monthKeys(from: Date, to: Date): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (d <= to) {
    out.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}
