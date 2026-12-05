import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';

const hit = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  type: z.string(),
  url: z.string(),
});

/**
 * Global search used by the command palette. Each entity type is only searched when the caller
 * may view it, and results come from the tenant-scoped client.
 */
export const searchRouter = new ApiRouter('/search', 'Search').route({
  method: 'get',
  path: '/',
  summary: 'Search across the workspace',
  query: z.object({ q: z.string().trim().min(2).max(100) }),
  response: z.object({ results: z.array(hit) }),
  handler: async ({ auth, query }) => {
    const q = query.q;
    const can = (p: Parameters<typeof auth.permissions.has>[0]) => auth.permissions.has(p);
    const [users, branches, roles] = await Promise.all([
      can('users.view')
        ? auth.db.user.findMany({
            where: {
              deletedAt: null,
              OR: [{ name: { contains: q } }, { email: { contains: q } }],
              ...(auth.allBranches
                ? {}
                : { branches: { some: { branchId: { in: auth.branchIds } } } }),
            },
            select: { id: true, name: true, email: true },
            take: 6,
          })
        : [],
      can('branches.view')
        ? auth.db.branch.findMany({
            where: {
              OR: [{ name: { contains: q } }, { code: { contains: q } }, { city: { contains: q } }],
              ...(auth.allBranches ? {} : { id: { in: auth.branchIds } }),
            },
            select: { id: true, name: true, code: true },
            take: 6,
          })
        : [],
      can('roles.view')
        ? auth.db.role.findMany({
            where: { name: { contains: q } },
            select: { id: true, name: true, description: true },
            take: 6,
          })
        : [],
    ]);
    return {
      results: [
        ...users.map((u) => ({
          id: u.id,
          title: u.name,
          subtitle: u.email,
          type: 'user',
          url: `/settings/users?user=${u.id}`,
        })),
        ...branches.map((b) => ({
          id: b.id,
          title: b.name,
          subtitle: b.code,
          type: 'branch',
          url: `/settings/branches?branch=${b.id}`,
        })),
        ...roles.map((r) => ({
          id: r.id,
          title: r.name,
          subtitle: r.description,
          type: 'role',
          url: `/settings/roles/${r.id}`,
        })),
      ],
    };
  },
});
