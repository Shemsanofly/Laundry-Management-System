import type { MeResponse } from '@linenflow/shared';
import { unauthorized } from '../../lib/errors.js';
import { effectivePermissions } from '../../lib/permissions.js';
import { prisma } from '../../lib/prisma.js';
import { signedFileUrl } from '../../lib/signed-url.js';

/** Builds the session payload (user, permissions, tenant, settings) returned by /auth/me. */
export async function buildMe(userId: string, tenantId: string): Promise<MeResponse> {
  const user = await prisma.user.findFirst({
    where: { id: userId, tenantId, deletedAt: null },
    include: {
      role: { include: { permissions: { select: { permissionKey: true } } } },
      branches: { select: { branchId: true } },
      tenant: {
        include: {
          settings: true,
          subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, include: { plan: true } },
        },
      },
    },
  });
  if (!user) throw unauthorized();
  const { tenant } = user;
  const settings = tenant.settings;
  const sub = tenant.subscriptions[0];
  const branchIds = user.branches.map((b) => b.branchId);

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      locale: user.locale === 'sw' ? 'sw' : 'en',
      avatarUrl: user.avatarAttachmentId ? signedFileUrl(user.avatarAttachmentId) : null,
      twoFactorEnabled: user.twoFactorEnabled,
      role: {
        id: user.role.id,
        key: user.role.key,
        name: user.role.name,
        audience: user.role.audience,
      },
      permissions: [...effectivePermissions(user.role)].sort(),
      branchIds,
      allBranches: branchIds.length === 0,
    },
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      status: tenant.status,
      logoUrl: tenant.logoAttachmentId ? signedFileUrl(tenant.logoAttachmentId) : null,
      brandColor: tenant.brandColor,
      settings: {
        defaultCurrency: (settings?.defaultCurrency ?? 'TZS') as 'TZS' | 'USD',
        timezone: settings?.timezone ?? 'Africa/Dar_es_Salaam',
        locale: settings?.locale === 'sw' ? 'sw' : 'en',
        dateFormat: (settings?.dateFormat ??
          'dd/MM/yyyy') as MeResponse['tenant']['settings']['dateFormat'],
      },
      subscription: sub
        ? {
            planCode: sub.plan.code,
            planName: sub.plan.name,
            status: sub.status,
            trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
          }
        : null,
    },
  };
}
