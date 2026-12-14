/**
 * Platform-wide switches (PlatformFeatureFlag). A missing row means the flag's default. Changes
 * reach this instance at once and other instances within the flag cache time (10 s).
 */
import {
  PLATFORM_FLAG_KEY_SCHEMA,
  PLATFORM_FLAG_KEYS,
  PLATFORM_FLAGS,
  platformFlagUpdateSchema,
  type PlatformFlagDto,
} from '@linenflow/shared';
import { z } from 'zod';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { invalidatePlatformFlags } from '../../../lib/platform-flags.js';
import { prisma } from '../../../lib/prisma.js';
import { requestMeta } from '../../../lib/request-meta.js';
import { iso, operatorAudit, personRef } from '../common.js';

async function listFlags(): Promise<{ data: PlatformFlagDto[] }> {
  const rows = await prisma.platformFeatureFlag.findMany({
    include: { updatedBy: { select: { id: true, name: true } } },
  });
  return {
    data: PLATFORM_FLAG_KEYS.map((key) => {
      const row = rows.find((r) => r.key === key);
      return {
        key,
        enabled: row?.enabled ?? PLATFORM_FLAGS[key].default,
        default: PLATFORM_FLAGS[key].default,
        overridden: Boolean(row),
        updatedAt: iso(row?.updatedAt),
        updatedBy: personRef(row?.updatedBy),
      };
    }),
  };
}

export const platformFlagsRouter = new PlatformRouter('/flags', 'Feature flags')
  .route({
    method: 'get',
    path: '/',
    summary: 'Platform flags with their defaults and current values',
    permission: 'health.view',
    handler: () => listFlags(),
  })
  .route({
    method: 'put',
    path: '/:key',
    summary: 'Turn a platform flag on or off',
    permission: 'flags.manage',
    params: z.object({ key: PLATFORM_FLAG_KEY_SCHEMA }),
    body: platformFlagUpdateSchema,
    handler: async ({ req, operator, params, body }) => {
      const before = await prisma.platformFeatureFlag.findUnique({ where: { key: params.key } });
      const from = before?.enabled ?? PLATFORM_FLAGS[params.key].default;
      await prisma.$transaction(async (tx) => {
        await tx.platformFeatureFlag.upsert({
          where: { key: params.key },
          create: { key: params.key, enabled: body.enabled, updatedById: operator.platformUserId },
          update: { enabled: body.enabled, updatedById: operator.platformUserId },
        });
        await operatorAudit(tx, operator, requestMeta(req), 'platform.flag.changed', {
          entityType: 'platform_flag',
          entityId: params.key,
          changes: { key: params.key, enabled: { from, to: body.enabled } },
        });
      });
      invalidatePlatformFlags();
      return listFlags();
    },
  });
