import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

/** How often each process deletes counters whose window ended more than an hour ago. */
const PURGE_EVERY_MS = 10 * 60 * 1000;
let lastPurge = 0;

/**
 * Rate-limit counters shared by every API instance, kept in the `RateLimitCounter` table
 * (UNLOGGED: counters are lost on a database crash, which only resets the limits).
 *
 * One fixed window per key: the first hit opens a window of `windowMs`; later hits in the
 * window add one; the first hit after it ends starts a new window. Each increment is one
 * atomic upsert, so concurrent requests on different instances count correctly.
 *
 * Select it with RATE_LIMIT_STORE=postgres. The limiter is built with passOnStoreError, so a
 * database error lets the request through (and is logged) rather than failing it.
 */
export class PostgresRateLimitStore implements Store {
  /** Keys are shared between instances: the limiter must not assume it saw every hit. */
  localKeys = false;
  prefix: string;
  private windowMs = 60_000;

  constructor(prefix: string) {
    this.prefix = `${prefix}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private key(key: string): string {
    return this.prefix + key;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const rows = await prisma.$queryRaw<{ hits: number; resetAt: Date }[]>`
      SELECT "hits", "resetAt" FROM "RateLimitCounter"
      WHERE "key" = ${this.key(key)} AND "resetAt" > now()`;
    const row = rows[0];
    return row ? { totalHits: row.hits, resetTime: row.resetAt } : undefined;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    this.maybePurge();
    const rows = await prisma.$queryRaw<{ hits: number; resetAt: Date }[]>`
      INSERT INTO "RateLimitCounter" ("key", "hits", "resetAt")
      VALUES (${this.key(key)}, 1, now() + make_interval(secs => ${this.windowMs / 1000}::double precision))
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE WHEN "RateLimitCounter"."resetAt" <= now() THEN 1
                      ELSE "RateLimitCounter"."hits" + 1 END,
        "resetAt" = CASE WHEN "RateLimitCounter"."resetAt" <= now() THEN EXCLUDED."resetAt"
                         ELSE "RateLimitCounter"."resetAt" END
      RETURNING "hits", "resetAt"`;
    const row = rows[0]!;
    return { totalHits: row.hits, resetTime: row.resetAt };
  }

  async decrement(key: string): Promise<void> {
    await prisma.$executeRaw`
      UPDATE "RateLimitCounter" SET "hits" = GREATEST("hits" - 1, 0)
      WHERE "key" = ${this.key(key)} AND "resetAt" > now()`;
  }

  async resetKey(key: string): Promise<void> {
    await prisma.$executeRaw`DELETE FROM "RateLimitCounter" WHERE "key" = ${this.key(key)}`;
  }

  private maybePurge(): void {
    const now = Date.now();
    if (now - lastPurge < PURGE_EVERY_MS) return;
    lastPurge = now;
    void purgeRateLimitCounters().catch((err: unknown) =>
      logger.warn({ err }, 'Could not purge expired rate-limit counters'),
    );
  }
}

/** Deletes counters whose window ended more than an hour ago. Returns how many were deleted. */
export async function purgeRateLimitCounters(): Promise<number> {
  return prisma.$executeRaw`
    DELETE FROM "RateLimitCounter" WHERE "resetAt" < now() - interval '1 hour'`;
}
