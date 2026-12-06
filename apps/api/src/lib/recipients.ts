import type { PermissionKey } from '@linenflow/shared';
import { prisma } from './prisma.js';

/**
 * Active staff users of a tenant who hold a permission (owners hold every staff permission) and,
 * when a branch is given, can see that branch. Used to address in-app notifications.
 */
export async function usersWithPermission(
  tenantId: string,
  permission: PermissionKey,
  branchId?: string,
): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      tenantId,
      status: 'ACTIVE',
      deletedAt: null,
      role: {
        audience: 'STAFF',
        OR: [{ isProtected: true }, { permissions: { some: { permissionKey: permission } } }],
      },
      ...(branchId
        ? { OR: [{ branches: { none: {} } }, { branches: { some: { branchId } } }] }
        : {}),
    },
    select: { id: true },
    take: 200,
  });
  return users.map((u) => u.id);
}
