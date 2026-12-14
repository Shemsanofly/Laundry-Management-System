import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, RowSelectionState, SortingState } from '@tanstack/react-table';
import {
  BanIcon,
  CheckCircle2Icon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  UsersIcon,
  XIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { UserStatusBadge } from '@/components/common/status-badge';
import { WriteAction } from '@/components/common/write-action';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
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
import { Hint } from '@/components/ui/tooltip';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys, useBranches, useRoles } from '@/features/admin-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated, UserDto } from '@/lib/types';
import { initials } from '@/lib/utils';
import { UserCreateDialog } from './user-create-dialog';
import { UserSheet } from './user-sheet';

const ALL = '__all';

export function UsersPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can, session } = useAuth();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [status, setStatus] = React.useState(ALL);
  const [roleId, setRoleId] = React.useState(() => params.get('role') ?? ALL);
  const [branchId, setBranchId] = React.useState(ALL);
  const [page, setPage] = React.useState(1);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'name', desc: false }]);
  const [selection, setSelection] = React.useState<RowSelectionState>({});
  const [createOpen, setCreateOpen] = React.useState(false);
  const { confirm, dialog } = useConfirm();
  const roles = useRoles();
  const branches = useBranches();
  const openUserId = params.get('user');

  React.useEffect(() => {
    setPage(1);
    setSelection({});
  }, [debounced, status, roleId, branchId, sorting]);

  const sort = sorting[0];
  const query = useQuery({
    queryKey: [...adminKeys.users, 'list', { debounced, status, roleId, branchId, page, sort }],
    queryFn: ({ signal }) =>
      api<Paginated<UserDto>>('/users', {
        signal,
        query: {
          page,
          pageSize: 20,
          search: debounced,
          status: status === ALL ? undefined : status,
          roleId: roleId === ALL ? undefined : roleId,
          branchId: branchId === ALL ? undefined : branchId,
          sortBy: sort?.id,
          sortOrder: sort?.desc ? 'desc' : 'asc',
        },
      }),
    placeholderData: (prev) => prev,
  });

  const bulkStatus = useMutation({
    mutationFn: async (next: 'ACTIVE' | 'DISABLED') => {
      const ids = Object.keys(selection).filter((id) => id !== session?.user.id);
      const results = await Promise.allSettled(
        ids.map((id) => api(`/users/${id}`, { method: 'PATCH', body: { status: next } })),
      );
      return {
        ok: results.filter((r) => r.status === 'fulfilled').length,
        failed: results.filter((r) => r.status === 'rejected').length,
      };
    },
    onSuccess: ({ ok, failed }) => {
      if (ok) toast.success(t('users.bulkUpdated', { count: ok }));
      if (failed) toast.error(t('users.bulkFailed', { count: failed }));
      setSelection({});
    },
    onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.users }),
  });

  const columns = React.useMemo<ColumnDef<UserDto, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('users.fields.name'),
        enableSorting: true,
        cell: ({ row: { original: u } }) => (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar className="size-8">
              <AvatarFallback className="text-xs">{initials(u.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-medium">
                <span className="truncate">{u.name}</span>
                {u.twoFactorEnabled && (
                  <Hint label={t('users.twoFactorOn')}>
                    <ShieldCheckIcon
                      className="text-success size-3.5"
                      aria-label={t('users.twoFactorOn')}
                    />
                  </Hint>
                )}
              </div>
              <div className="text-muted-foreground truncate text-xs">{u.jobTitle || u.email}</div>
            </div>
          </div>
        ),
      },
      {
        id: 'email',
        header: t('users.fields.email'),
        enableSorting: true,
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.email}</span>,
      },
      {
        id: 'role',
        header: t('users.fields.role'),
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.role.isProtected ? 'default' : 'outline'}>
            {row.original.role.name}
          </Badge>
        ),
      },
      {
        id: 'branches',
        header: t('users.fields.branches'),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.branches.length === 0 ? (
            <span className="text-muted-foreground">{t('users.allBranches')}</span>
          ) : (
            <span className="text-muted-foreground">
              {row.original.branches.map((b) => b.code).join(', ')}
            </span>
          ),
      },
      {
        id: 'status',
        header: t('users.fields.status'),
        enableSorting: false,
        cell: ({ row }) => (
          <UserStatusBadge status={row.original.status} locked={row.original.isLocked} />
        ),
      },
      {
        id: 'lastLoginAt',
        header: t('users.fields.lastLogin'),
        enableSorting: true,
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">
            {row.original.lastLoginAt ? f.relative(row.original.lastLoginAt) : t('users.never')}
          </span>
        ),
      },
    ],
    [t, f],
  );

  const selectedCount = Object.keys(selection).length;
  const filtersActive = Boolean(debounced) || status !== ALL || roleId !== ALL || branchId !== ALL;
  const clearFilters = () => {
    setSearch('');
    setStatus(ALL);
    setRoleId(ALL);
    setBranchId(ALL);
  };

  const askBulk = (next: 'ACTIVE' | 'DISABLED') =>
    confirm({
      title:
        next === 'DISABLED'
          ? t('users.bulkDisableTitle', { count: selectedCount })
          : t('users.bulkEnableTitle', { count: selectedCount }),
      description: next === 'DISABLED' ? t('users.bulkDisableDescription') : undefined,
      destructive: next === 'DISABLED',
      confirmLabel: next === 'DISABLED' ? t('users.disable') : t('users.enable'),
      onConfirm: () => bulkStatus.mutateAsync(next),
    });

  return (
    <>
      <PageHeader
        title={t('users.title')}
        description={t('users.description')}
        actions={
          can('users.create') && (
            <WriteAction>
              <Button onClick={() => setCreateOpen(true)}>
                <PlusIcon /> {t('users.add')}
              </Button>
            </WriteAction>
          )
        }
      />

      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative lg:w-72">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('users.searchPlaceholder')}
            aria-label={t('common.search')}
            className="pl-8"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="lg:w-36" aria-label={t('users.fields.status')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('users.anyStatus')}</SelectItem>
              <SelectItem value="ACTIVE">{t('users.status.ACTIVE')}</SelectItem>
              <SelectItem value="DISABLED">{t('users.status.DISABLED')}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={roleId} onValueChange={setRoleId}>
            <SelectTrigger className="lg:w-44" aria-label={t('users.fields.role')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('users.anyRole')}</SelectItem>
              {roles.data
                ?.filter((r) => r.audience === 'STAFF')
                .map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Select value={branchId} onValueChange={setBranchId}>
            <SelectTrigger className="lg:w-40" aria-label={t('users.fields.branches')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('users.anyBranch')}</SelectItem>
              {branches.data?.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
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

      {selectedCount > 0 && can('users.edit') && (
        <div
          className="bg-accent/50 mb-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
          role="region"
          aria-label={t('table.bulkActions')}
        >
          <span className="font-medium">{t('table.selected', { count: selectedCount })}</span>
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={() => askBulk('ACTIVE')}>
              <CheckCircle2Icon /> {t('users.enable')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => askBulk('DISABLED')}>
              <BanIcon /> {t('users.disable')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelection({})}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      )}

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
          getRowId={(u) => u.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          sorting={sorting}
          onSortingChange={setSorting}
          selectable={can('users.edit')}
          rowSelection={selection}
          onRowSelectionChange={setSelection}
          onRowClick={(u) => setParams((p) => (p.set('user', u.id), p))}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('users.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={UsersIcon}
                title={t('users.empty')}
                description={t('users.emptyDescription')}
              />
            )
          }
        />
      )}

      {can('users.create') && <UserCreateDialog open={createOpen} onOpenChange={setCreateOpen} />}
      <UserSheet
        userId={openUserId}
        onClose={() =>
          setParams((p) => {
            p.delete('user');
            return p;
          })
        }
      />
      {dialog}
    </>
  );
}
