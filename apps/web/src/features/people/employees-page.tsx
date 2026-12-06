import { EMPLOYEE_STATUSES, type EmployeeDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { IdCardIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { DepartmentsTab } from './departments-tab';
import { EmployeeSheet, NEW_EMPLOYEE } from './employee-sheet';
import { BranchFilter, EmployeeStatusBadge } from './people-bits';
import { ALL, peopleKeys, useDepartments } from './queries';

export function EmployeesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'departments' ? 'departments' : 'employees';
  const open = params.get('employee');
  const setOpen = (id: string | null) =>
    setParams((p) => {
      if (id) p.set('employee', id);
      else p.delete('employee');
      return p;
    });

  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [branchId, setBranchId] = React.useState(ALL);
  const [departmentId, setDepartmentId] = React.useState(ALL);
  const [status, setStatus] = React.useState<string>('ACTIVE');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced, branchId, departmentId, status]);
  const departments = useDepartments(true);

  const filters = {
    search: debounced,
    branchId: branchId === ALL ? undefined : branchId,
    departmentId: departmentId === ALL ? undefined : departmentId,
    status: status === ALL ? undefined : status,
  };
  const query = useQuery({
    queryKey: [...peopleKeys.employees, 'list', { ...filters, page }],
    queryFn: ({ signal }) =>
      api<Paginated<EmployeeDto>>('/employees', {
        signal,
        query: { ...filters, page, pageSize: 20 },
      }),
    placeholderData: (prev) => prev,
  });

  const showCost = can('employees.edit');
  const columns = React.useMemo<ColumnDef<EmployeeDto, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('people.fields.name'),
        cell: ({ row: { original: e } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{e.name}</div>
            <div className="text-muted-foreground truncate font-mono text-xs">
              {e.employeeNumber}
            </div>
          </div>
        ),
      },
      {
        id: 'role',
        header: t('people.fields.jobTitle'),
        cell: ({ row: { original: e } }) => (
          <div className="min-w-0 text-sm">
            <div className="truncate">{e.jobTitle ?? '—'}</div>
            <div className="text-muted-foreground truncate text-xs">
              {e.department?.name ?? t('people.noDepartment')}
            </div>
          </div>
        ),
      },
      {
        id: 'branch',
        header: t('people.fields.branch'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.branch.name}</span>
        ),
      },
      ...(showCost
        ? [
            {
              id: 'hourlyCost',
              header: () => (
                <span className="block text-right">{t('people.fields.hourlyCost')}</span>
              ),
              cell: ({ row }: { row: { original: EmployeeDto } }) => (
                <span className="tabular block text-right">
                  {row.original.hourlyCost ? f.money(row.original.hourlyCost, 'TZS') : '—'}
                </span>
              ),
            } satisfies ColumnDef<EmployeeDto, unknown>,
          ]
        : []),
      {
        id: 'status',
        header: t('people.fields.status'),
        cell: ({ row: { original: e } }) => (
          <div className="flex flex-wrap gap-1">
            <EmployeeStatusBadge status={e.status} />
            {e.clockedInAt && (
              <Badge variant="info" title={f.dateTime(e.clockedInAt)}>
                {t('people.clockedInSince', { time: f.dateTime(e.clockedInAt) })}
              </Badge>
            )}
            {e.user && <Badge variant="outline">{t('people.hasLogin')}</Badge>}
          </div>
        ),
      },
    ],
    [t, f, showCost],
  );

  const filtersActive =
    Boolean(debounced) || branchId !== ALL || departmentId !== ALL || status !== 'ACTIVE';
  const clearFilters = () => {
    setSearch('');
    setBranchId(ALL);
    setDepartmentId(ALL);
    setStatus('ACTIVE');
  };

  return (
    <>
      <PageHeader
        title={t('people.employees.title')}
        description={t('people.employees.description')}
        actions={
          can('employees.create') &&
          can('employees.edit') &&
          tab === 'employees' && (
            <Button onClick={() => setOpen(NEW_EMPLOYEE)}>
              <PlusIcon /> {t('people.employees.add')}
            </Button>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={(v) =>
          setParams(
            (p) => {
              if (v === 'departments') p.set('tab', v);
              else p.delete('tab');
              return p;
            },
            { replace: true },
          )
        }
      >
        <TabsList className="mb-4">
          <TabsTrigger value="employees">{t('people.employees.tab')}</TabsTrigger>
          <TabsTrigger value="departments">{t('people.departments.tab')}</TabsTrigger>
        </TabsList>
        <TabsContent value="employees">
          <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="relative lg:w-72">
              <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('people.employees.searchPlaceholder')}
                aria-label={t('common.search')}
                className="pl-8"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 lg:flex">
              <BranchFilter value={branchId} onChange={setBranchId} />
              <Select value={departmentId} onValueChange={setDepartmentId}>
                <SelectTrigger className="lg:w-44" aria-label={t('people.fields.department')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t('people.anyDepartment')}</SelectItem>
                  {(departments.data ?? []).map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="lg:w-36" aria-label={t('people.fields.status')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t('people.anyStatus')}</SelectItem>
                  {EMPLOYEE_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`people.employeeStatus.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {filtersActive && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                <XIcon /> {t('common.clearFilters')}
              </Button>
            )}
          </div>
          {query.isError ? (
            <ErrorState
              error={query.error}
              onRetry={() => void query.refetch()}
              className="bg-card rounded-xl border"
            />
          ) : (
            <DataTable
              columns={columns}
              data={query.data?.data}
              meta={query.data?.meta}
              onPageChange={setPage}
              loading={query.isFetching}
              getRowId={(e) => e.id}
              onRowClick={(e) => setOpen(e.id)}
              empty={
                filtersActive ? (
                  <EmptyState
                    icon={SearchIcon}
                    title={t('people.employees.noMatches')}
                    description={t('common.tryDifferentFilters')}
                  />
                ) : (
                  <EmptyState
                    icon={IdCardIcon}
                    title={t('people.employees.empty')}
                    description={t('people.employees.emptyDescription')}
                  />
                )
              }
            />
          )}
        </TabsContent>
        <TabsContent value="departments">
          <DepartmentsTab />
        </TabsContent>
      </Tabs>
      <EmployeeSheet target={open} onClose={() => setOpen(null)} />
    </>
  );
}
