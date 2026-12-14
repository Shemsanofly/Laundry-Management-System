import { type Prisma } from '@prisma/client';

/** Minimal structural type: works with the root client and tenant-scoped transactions. */
interface RawClient {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray | Prisma.Sql,
    ...values: unknown[]
  ): PromiseLike<T>;
}

/**
 * Allocates the next document number for a tenant, e.g. `ORD-2026-000042`. Must be called inside
 * the transaction that creates the document: the sequence row stays locked until it commits, so
 * concurrent requests get distinct numbers and a rolled-back transaction leaves no gap.
 */
export async function nextDocumentNumber(
  tx: RawClient,
  tenantId: string,
  key: string,
  prefix: string,
  at: Date = new Date(),
): Promise<string> {
  const year = at.getUTCFullYear();
  // One statement creates or increments the row and locks it until the transaction ends.
  // Timestamps are stored as UTC without a time zone, like every Prisma DateTime.
  const rows = await tx.$queryRaw<{ nextValue: number }[]>`
    INSERT INTO "NumberSequence" ("tenantId", "key", "year", "nextValue", "updatedAt")
    VALUES (${tenantId}, ${key}, ${year}, 2, timezone('UTC', now()))
    ON CONFLICT ("tenantId", "key", "year")
    DO UPDATE SET "nextValue" = "NumberSequence"."nextValue" + 1, "updatedAt" = timezone('UTC', now())
    RETURNING "nextValue"`;
  const value = Number(rows[0]!.nextValue) - 1;
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`;
}
