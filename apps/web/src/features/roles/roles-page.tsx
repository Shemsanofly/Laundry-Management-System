import { LockIcon, PlusIcon, ShieldCheckIcon, UsersIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { useRoles } from '@/features/admin-queries';
import { RoleCreateDialog } from './role-create-dialog';

export function RolesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const roles = useRoles();
  const [createOpen, setCreateOpen] = React.useState(false);
  const retry = () => void roles.refetch();

  return (
    <>
      <PageHeader
        title={t('roles.title')}
        description={t('roles.description')}
        actions={
          can('roles.create') && (
            <Button onClick={() => setCreateOpen(true)}>
              <PlusIcon /> {t('roles.add')}
            </Button>
          )
        }
      />
      {roles.isError ? (
        <ErrorState error={roles.error} onRetry={retry} className="bg-card rounded-xl border" />
      ) : roles.isPending ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
      ) : roles.data.length === 0 ? (
        <EmptyState icon={ShieldCheckIcon} title={t('roles.empty')} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {roles.data.map((role) => (
            <li key={role.id}>
              <Card className="hover:border-primary/40 focus-within:ring-ring/30 group relative h-full p-4 transition focus-within:ring-[3px] hover:shadow-sm">
                <div className="mb-1 flex items-start justify-between gap-2">
                  <Link
                    to={`/roles/${role.id}`}
                    className="font-medium after:absolute after:inset-0 after:content-[''] focus:outline-none"
                  >
                    {role.name}
                  </Link>
                  <div className="flex shrink-0 gap-1">
                    {role.isProtected ? (
                      <Badge>
                        <LockIcon /> {t('roles.protected')}
                      </Badge>
                    ) : role.isSystem ? (
                      <Badge variant="outline">{t('roles.system')}</Badge>
                    ) : (
                      <Badge variant="info">{t('roles.custom')}</Badge>
                    )}
                    {role.audience === 'CUSTOMER' && (
                      <Badge variant="secondary">{t('roles.portal')}</Badge>
                    )}
                  </div>
                </div>
                <p className="text-muted-foreground line-clamp-2 min-h-10 text-sm">
                  {role.description || t('roles.noDescription')}
                </p>
                <div className="text-muted-foreground mt-3 flex items-center gap-4 text-xs">
                  <span className="inline-flex items-center gap-1">
                    <UsersIcon className="size-3.5" />{' '}
                    {t('roles.userCount', { count: role.userCount })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheckIcon className="size-3.5" />{' '}
                    {t('roles.permissionCount', { count: role.permissions.length })}
                  </span>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {can('roles.create') && (
        <RoleCreateDialog open={createOpen} onOpenChange={setCreateOpen} roles={roles.data ?? []} />
      )}
    </>
  );
}
