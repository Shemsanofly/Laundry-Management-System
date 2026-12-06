import type { DepartmentDto, EmployeeDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useBranches } from '@/features/admin-queries';
import { useAuth } from '@/features/auth/auth-context';
import { api, ApiError } from '@/lib/api';
import type { Paginated } from '@/lib/types';

export const peopleKeys = {
  all: ['people'] as const,
  departments: ['people', 'departments'] as const,
  employees: ['people', 'employees'] as const,
  shifts: ['people', 'shifts'] as const,
  attendance: ['people', 'attendance'] as const,
};

/** Select value standing for "no filter" / "none" (Radix Select needs a non-empty value). */
export const ALL = '__all';
export const NONE = '__none';

export function useDepartments(includeInactive = false) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...peopleKeys.departments, { includeInactive }],
    queryFn: ({ signal }) =>
      api<{ data: DepartmentDto[] }>('/departments', {
        signal,
        query: { includeInactive },
      }).then((r) => r.data),
    enabled: can('employees.view'),
  });
}

/** Active employees for pickers (the API caps a page at 100). */
export function useActiveEmployees(branchId?: string) {
  const { can } = useAuth();
  return useQuery({
    queryKey: [...peopleKeys.employees, 'options', { branchId }],
    queryFn: ({ signal }) =>
      api<Paginated<EmployeeDto>>('/employees', {
        signal,
        query: { status: 'ACTIVE', branchId, page: 1, pageSize: 100 },
      }).then((r) => r.data),
    enabled: can('employees.view'),
    placeholderData: (prev) => prev,
  });
}

/**
 * Branches the user can pick from. Listing branches needs `branches.view`; without it the branch
 * filter is not offered (the API already limits records to the user's branches).
 */
export function useBranchOptions() {
  const { can, session } = useAuth();
  const branches = useBranches();
  const user = session?.user;
  if (!can('branches.view') || !branches.data || !user) return [];
  return branches.data.filter(
    (b) => b.isActive && (user.allBranches || user.branchIds.includes(b.id)),
  );
}

// ── Dates (yyyy-MM-dd strings, calendar arithmetic in UTC so they never shift) ──

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `day`. */
export function startOfWeek(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The calendar day (yyyy-MM-dd) of an instant in the workspace timezone. */
export function dayInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/** HH:mm of an instant in the workspace timezone. */
export function timeInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

const ISO_INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z/g;

/**
 * Text for a conflict the API reported. Known codes get a translated explanation; the server's
 * own message (which names the employee) follows, with UTC instants shown in workspace time.
 */
export function conflictText(
  err: unknown,
  t: TFunction,
  formatInstant: (iso: string) => string,
): string | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const detail = err.message.replace(ISO_INSTANT, (m) => formatInstant(m));
  const known = t(`people.errors.${err.code}`, { defaultValue: '' });
  return known ? `${known} ${detail}` : detail;
}
