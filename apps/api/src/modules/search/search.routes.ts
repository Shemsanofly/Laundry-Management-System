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
    const branchScope = auth.allBranches ? {} : { branchId: { in: auth.branchIds } };
    const [users, branches, roles, customers, orders, invoices] = await Promise.all([
      can('users.view')
        ? auth.db.user.findMany({
            where: {
              deletedAt: null,
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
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
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { code: { contains: q, mode: 'insensitive' } },
                { city: { contains: q, mode: 'insensitive' } },
              ],
              ...(auth.allBranches ? {} : { id: { in: auth.branchIds } }),
            },
            select: { id: true, name: true, code: true },
            take: 6,
          })
        : [],
      can('roles.view')
        ? auth.db.role.findMany({
            where: { name: { contains: q, mode: 'insensitive' } },
            select: { id: true, name: true, description: true },
            take: 6,
          })
        : [],
      can('customers.view')
        ? auth.db.customer.findMany({
            where: {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { code: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: { id: true, name: true, code: true },
            take: 6,
          })
        : [],
      can('orders.view')
        ? auth.db.laundryOrder.findMany({
            where: {
              ...branchScope,
              OR: [
                { orderNumber: { contains: q, mode: 'insensitive' } },
                { customerReference: { contains: q, mode: 'insensitive' } },
                { customer: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: { id: true, orderNumber: true, customer: { select: { name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 6,
          })
        : [],
      can('invoices.view')
        ? auth.db.invoice.findMany({
            where: {
              ...branchScope,
              OR: [
                { invoiceNumber: { contains: q, mode: 'insensitive' } },
                { customer: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: { id: true, invoiceNumber: true, customer: { select: { name: true } } },
            orderBy: { createdAt: 'desc' },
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
          url: `/users?user=${u.id}`,
        })),
        ...branches.map((b) => ({
          id: b.id,
          title: b.name,
          subtitle: b.code,
          type: 'branch',
          url: `/branches?branch=${b.id}`,
        })),
        ...customers.map((c) => ({
          id: c.id,
          title: c.name,
          subtitle: c.code,
          type: 'customer',
          url: `/customers/${c.id}`,
        })),
        ...orders.map((o) => ({
          id: o.id,
          title: o.orderNumber,
          subtitle: o.customer.name,
          type: 'order',
          url: `/orders/${o.id}`,
        })),
        ...invoices.map((i) => ({
          id: i.id,
          title: i.invoiceNumber ?? 'Draft invoice',
          subtitle: i.customer.name,
          type: 'invoice',
          url: `/invoices/${i.id}`,
        })),
        ...roles.map((r) => ({
          id: r.id,
          title: r.name,
          subtitle: r.description,
          type: 'role',
          url: `/roles/${r.id}`,
        })),
      ],
    };
  },
});
