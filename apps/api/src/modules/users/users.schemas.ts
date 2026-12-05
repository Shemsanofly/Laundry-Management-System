import { z } from 'zod';
import { paginatedSchema, paginationQuery, searchQuery, sortOrder } from '../../lib/pagination.js';

export const listUsersQuery = z.object({
  ...paginationQuery,
  search: searchQuery,
  status: z.enum(['ACTIVE', 'INVITED', 'DISABLED']).optional(),
  roleId: z.string().max(40).optional(),
  branchId: z.string().max(40).optional(),
  sortBy: z.enum(['name', 'email', 'createdAt', 'lastLoginAt']).default('name'),
  sortOrder: sortOrder,
});

export const userDto = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  jobTitle: z.string().nullable(),
  status: z.enum(['ACTIVE', 'INVITED', 'DISABLED']),
  locale: z.string(),
  role: z.object({
    id: z.string(),
    key: z.string().nullable(),
    name: z.string(),
    isProtected: z.boolean(),
  }),
  branches: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
  twoFactorEnabled: z.boolean(),
  isLocked: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});
export type UserDto = z.infer<typeof userDto>;

export const userListResponse = paginatedSchema(userDto);
