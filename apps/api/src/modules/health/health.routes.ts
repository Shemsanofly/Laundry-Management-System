import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';

const startedAt = new Date();
let shuttingDown = false;
export function markShuttingDown() {
  shuttingDown = true;
}

export const healthRouter = new ApiRouter('/health', 'Health')
  .publicRoute({
    method: 'get',
    path: '/live',
    summary: 'Liveness probe (process is running)',
    response: z.object({ status: z.literal('ok'), uptimeSeconds: z.number() }),
    handler: async () => ({
      status: 'ok' as const,
      uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
    }),
  })
  .publicRoute({
    method: 'get',
    path: '/ready',
    summary: 'Readiness probe (database reachable, not shutting down)',
    response: z.object({ status: z.literal('ok'), database: z.literal('ok') }),
    handler: async () => {
      if (shuttingDown) throw new AppError(503, 'SHUTTING_DOWN', 'Server is shutting down');
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch {
        throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database is not reachable');
      }
      return { status: 'ok' as const, database: 'ok' as const };
    },
  });
