import { RESOURCES } from '@linenflow/shared';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

/**
 * Ensures the Permission table contains every permission of the shared catalog. Idempotent; runs
 * on API start-up and in the seed script so deployments stay in sync with the code.
 */
export async function syncPermissionCatalog(): Promise<void> {
  const rows = RESOURCES.flatMap((r) =>
    r.actions.map((action) => ({
      key: `${r.key}.${action}`,
      resource: r.key,
      action,
      module: r.module,
    })),
  );
  const { count } = await prisma.permission.createMany({ data: rows, skipDuplicates: true });
  if (count > 0) logger.info({ added: count }, 'permission catalog synchronised');
  const known = new Set(rows.map((r) => r.key));
  const stale = await prisma.permission.findMany({ select: { key: true } });
  const orphaned = stale.filter((p) => !known.has(p.key)).map((p) => p.key);
  if (orphaned.length)
    logger.warn({ orphaned }, 'permissions in database are no longer in the catalog');
}
