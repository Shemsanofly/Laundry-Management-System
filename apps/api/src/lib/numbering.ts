import { type Prisma } from '@prisma/client';

/** Minimal structural type: works with the root client and tenant-scoped transactions. */
interface RawClient {
  $executeRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]): PromiseLike<number>;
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
  await tx.$executeRaw`
    INSERT INTO NumberSequence (tenantId, \`key\`, year, nextValue, updatedAt)
    VALUES (${tenantId}, ${key}, ${year}, 2, NOW(3))
    ON DUPLICATE KEY UPDATE nextValue = nextValue + 1, updatedAt = NOW(3)`;
  const rows = await tx.$queryRaw<{ nextValue: number }[]>`
    SELECT nextValue FROM NumberSequence
    WHERE tenantId = ${tenantId} AND \`key\` = ${key} AND year = ${year}`;
  const value = Number(rows[0]!.nextValue) - 1;
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`;
}
