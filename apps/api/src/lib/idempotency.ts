import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import { AppError } from './errors.js';
import { logger } from './logger.js';
import { isUniqueViolation, Prisma, prisma } from './prisma.js';

/**
 * Idempotency for mutating requests (AD-11). A client that may retry a request (a flaky mobile
 * connection, or the offline outbox replaying what was captured without a network) sends an
 * `Idempotency-Key` header with a value it generated once for that action.
 *
 *  - The first request runs normally; its response (status and body) is stored with the key.
 *  - A repeat with the same key and the same request returns the stored response, with an
 *    `Idempotent-Replayed: true` header, and does not act again.
 *  - A repeat with the same key but a different method, path or body is refused (422): keys are
 *    single-use.
 *  - A repeat while the first is still running gets 409 `IDEMPOTENCY_IN_PROGRESS`; retry later.
 *  - Server errors (5xx) and responses that depend on the caller's state rather than the request
 *    (401, 403, 408, 429) are not stored, so a retry runs again.
 *
 * Keys are scoped to the user, so two people can never collide. Records are kept for
 * `IDEMPOTENCY_RETENTION_DAYS` days; see `purgeIdempotencyRecords`.
 */

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_RETENTION_DAYS = 7;
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const NOT_STORED = new Set([401, 403, 408, 429]);

function requestHash(method: string, path: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method}\n${path}\n${JSON.stringify(body ?? null)}`)
    .digest('hex');
}

export interface IdempotencyOptions {
  /** Refuse requests without a key (400). Default: the key is optional. */
  required?: boolean;
}

/**
 * Route middleware (`middleware: [idempotent()]`). Runs after authentication, so the key is
 * scoped to the verified user and tenant.
 */
export function idempotent(options: IdempotencyOptions = {}): RequestHandler {
  return async (req, res, next) => {
    const key = req.get(IDEMPOTENCY_HEADER);
    const auth = req.auth;
    if (!key || !auth) {
      if (options.required)
        throw new AppError(
          400,
          'IDEMPOTENCY_KEY_REQUIRED',
          'An Idempotency-Key header is required',
        );
      return next();
    }
    if (!KEY_PATTERN.test(key)) {
      throw new AppError(
        400,
        'IDEMPOTENCY_KEY_INVALID',
        'Idempotency-Key must be 8–64 letters, digits, dashes or underscores',
      );
    }
    const path = req.originalUrl.split('?')[0]!.slice(0, 255);
    const hash = requestHash(req.method, path, req.body);
    const scope = { tenantId: auth.tenantId, userId: auth.userId, key };

    let recordId: string;
    try {
      const created = await prisma.idempotencyRecord.create({
        data: { ...scope, method: req.method, path, requestHash: hash },
        select: { id: true },
      });
      recordId = created.id;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const existing = await prisma.idempotencyRecord.findUnique({
        where: { tenantId_userId_key: scope },
      });
      if (!existing) throw err;
      if (existing.requestHash !== hash) {
        throw new AppError(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'This Idempotency-Key was already used for a different request',
        );
      }
      if (existing.status === 'IN_PROGRESS') {
        throw new AppError(
          409,
          'IDEMPOTENCY_IN_PROGRESS',
          'The same request is still being processed. Try again shortly.',
        );
      }
      res.setHeader('Idempotent-Replayed', 'true');
      const status = existing.responseStatus ?? 200;
      if (existing.responseBody === null || existing.responseBody === undefined)
        res.status(status).end();
      else res.status(status).json(existing.responseBody);
      return;
    }

    // Capture what the handler (or the error handler) sends.
    let body: unknown = undefined;
    const json = res.json.bind(res);
    res.json = (payload: unknown) => {
      body = payload;
      return json(payload);
    };
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      const status = res.statusCode;
      const keep = res.writableFinished && status < 500 && !NOT_STORED.has(status);
      const write = keep
        ? prisma.idempotencyRecord.update({
            where: { id: recordId },
            data: {
              status: 'COMPLETED',
              responseStatus: status,
              responseBody:
                body === undefined || body === null
                  ? Prisma.DbNull
                  : (body as Prisma.InputJsonValue),
              completedAt: new Date(),
            },
          })
        : prisma.idempotencyRecord.delete({ where: { id: recordId } });
      write.catch((err: unknown) =>
        logger.error({ err, path }, 'failed to settle idempotency record'),
      );
    };
    res.on('finish', settle);
    res.on('close', settle);
    next();
  };
}

/** Deletes records older than the retention period. Returns how many were removed. */
export async function purgeIdempotencyRecords(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - IDEMPOTENCY_RETENTION_DAYS * 86_400_000);
  const { count } = await prisma.idempotencyRecord.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return count;
}
