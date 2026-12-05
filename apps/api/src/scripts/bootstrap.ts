/**
 * Production-safe bootstrap, run on every container start after `prisma migrate deploy`:
 * ensures the permission catalog and the subscription plans exist. Idempotent; never creates
 * demo workspaces or accounts.
 *
 *   node dist/scripts/bootstrap.js
 */
import { seedDefaultPlans } from '../lib/default-plans.js';
import { logger } from '../lib/logger.js';
import { syncPermissionCatalog } from '../lib/permission-sync.js';
import { prisma } from '../lib/prisma.js';

async function main() {
  await syncPermissionCatalog();
  await seedDefaultPlans(prisma);
  logger.info('Bootstrap complete: permission catalog and subscription plans are up to date');
}

main()
  .catch((err: unknown) => {
    logger.error({ err }, 'Bootstrap failed');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
