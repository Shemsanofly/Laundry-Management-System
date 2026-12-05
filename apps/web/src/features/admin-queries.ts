import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api';
import type { BranchDto, RoleDto } from '@/lib/types';

export const adminKeys = {
  roles: ['roles'] as const,
  role: (id: string) => ['roles', id] as const,
  branches: ['branches'] as const,
  users: ['users'] as const,
  tenant: ['tenant'] as const,
};

export function useRoles() {
  const { canAny } = useAuth();
  return useQuery({
    queryKey: adminKeys.roles,
    queryFn: () => api<{ data: RoleDto[] }>('/roles').then((r) => r.data),
    enabled: canAny(['roles.view', 'users.view']),
  });
}

export function useBranches() {
  return useQuery({
    queryKey: adminKeys.branches,
    queryFn: () => api<{ data: BranchDto[] }>('/branches').then((r) => r.data),
  });
}
