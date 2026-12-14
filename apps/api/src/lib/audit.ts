import type { AuditAction, AuditEntityType } from '@linenflow/shared';
import type { Prisma } from '@prisma/client';
import type { RequestMeta } from './request-meta.js';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'token',
  'tokenHash',
  'twoFactorSecretEnc',
  'secret',
]);

export type AuditActor =
  | { type: 'USER'; userId: string }
  | { type: 'PLATFORM_USER'; platformUserId: string }
  | { type: 'SYSTEM' };

export interface AuditEntry {
  tenantId: string | null;
  actor: AuditActor;
  action: AuditAction;
  entityType?: AuditEntityType;
  entityId?: string;
  changes?: Record<string, unknown> | null;
  meta?: RequestMeta;
}

/** Minimal structural type so both the root client and tenant-scoped transactions can be used. */
export interface AuditWriter {
  auditLog: {
    create(args: { data: Prisma.AuditLogUncheckedCreateInput }): PromiseLike<unknown>;
  };
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SENSITIVE_KEYS.has(k) ? '[REDACTED]' : redact(v),
      ]),
    );
  }
  return value;
}

function normalize(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === 'object' && 'toFixed' in v) return String(v); // Prisma.Decimal
  return v;
}

/** Field-level diff of `before` → `after` for the given keys, with sensitive fields redacted. */
export function diff<T extends object>(
  before: T,
  after: Partial<T>,
  keys: readonly (keyof T & string)[],
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of keys) {
    if (!(key in after)) continue;
    const from = normalize(before[key]);
    const to = normalize(after[key]);
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    out[key] = SENSITIVE_KEYS.has(key) ? { from: '[REDACTED]', to: '[REDACTED]' } : { from, to };
  }
  return out;
}

export async function recordAudit(db: AuditWriter, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      tenantId: entry.tenantId,
      actorType: entry.actor.type,
      actorUserId: entry.actor.type === 'USER' ? entry.actor.userId : null,
      actorPlatformUserId: entry.actor.type === 'PLATFORM_USER' ? entry.actor.platformUserId : null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      changes: entry.changes ? (redact(entry.changes) as Prisma.InputJsonValue) : undefined,
      ip: entry.meta?.ip ?? null,
      userAgent: entry.meta?.userAgent ?? null,
      requestId: entry.meta?.requestId ?? null,
    },
  });
}

/** Shorthand for an audit entry written by the signed-in user. */
export function auditByUser(
  db: AuditWriter,
  auth: { tenantId: string; userId: string },
  meta: RequestMeta,
  action: AuditAction,
  entityType: AuditEntityType,
  entityId: string,
  changes?: Record<string, unknown> | null,
): Promise<void> {
  return recordAudit(db, {
    tenantId: auth.tenantId,
    actor: { type: 'USER', userId: auth.userId },
    action,
    entityType,
    entityId,
    changes: changes ?? null,
    meta,
  });
}
