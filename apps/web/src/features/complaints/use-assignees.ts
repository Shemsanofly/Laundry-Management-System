import { useQuery } from '@tanstack/react-query';
import { serviceDeskKeys } from '@/features/portal/queries';
import { api } from '@/lib/api';

/** Active staff members a complaint can be assigned to. */
export function useAssignees(enabled = true) {
  return useQuery({
    queryKey: serviceDeskKeys.assignees,
    queryFn: () =>
      api<{ data: { id: string; name: string }[] }>('/complaints/assignees').then((r) => r.data),
    enabled,
    staleTime: 5 * 60_000,
  });
}
