import { zodResolver } from '@hookform/resolvers/zod';
import { roleUpdateSchema } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeftIcon, InfoIcon, LockIcon, Trash2Icon, UsersIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys } from '@/features/admin-queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { RoleDto } from '@/lib/types';
import { PermissionMatrix, usePermissionSet } from './permission-matrix';

const STAFF_MODULES = [
  'overview',
  'customers',
  'operations',
  'logistics',
  'inventory',
  'finance',
  'people',
  'administration',
];

export function RoleDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can, session, reloadSession } = useAuth();
  const { confirm, dialog } = useConfirm();
  const role = useQuery({
    queryKey: adminKeys.role(id),
    queryFn: () => api<RoleDto>(`/roles/${id}`),
  });
  const [perms, setPerms] = usePermissionSet(role.data?.permissions);
  const form = useForm<{ name: string; description: string }>({
    resolver: zodResolver(roleUpdateSchema.pick({ name: true, description: true })) as never,
  });

  React.useEffect(() => {
    if (role.data) form.reset({ name: role.data.name, description: role.data.description ?? '' });
  }, [role.data, form]);

  const mine = React.useMemo(() => new Set<string>(session?.user.permissions ?? []), [session]);
  const isOwner = session?.user.role.key === 'owner';
  const readOnly =
    !can('roles.edit') || Boolean(role.data?.isProtected) || role.data?.key === 'owner';
  const permsDirty = role.data
    ? perms.size !== role.data.permissions.length ||
      role.data.permissions.some((p) => !perms.has(p))
    : false;
  const dirty = !readOnly && (permsDirty || form.formState.isDirty);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  React.useEffect(() => {
    if (blocker.state === 'blocked') {
      confirm({
        title: t('common.unsavedTitle'),
        description: t('common.unsavedDescription'),
        confirmLabel: t('common.discard'),
        destructive: true,
        onConfirm: () => blocker.proceed(),
        onCancel: () => blocker.reset(),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker.state]);

  const save = useMutation({
    mutationFn: (values: { name: string; description: string }) =>
      api<RoleDto>(`/roles/${id}`, {
        method: 'PATCH',
        body: { ...values, permissions: [...perms] },
      }),
    onSuccess: (updated) => {
      qc.setQueryData(adminKeys.role(id), updated);
      void qc.invalidateQueries({ queryKey: adminKeys.roles });
      toast.success(t('roles.saved', { name: updated.name }));
      // The current user's own permissions may have changed.
      if (session?.user.role.id === id) void reloadSession();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'ROLE_NAME_TAKEN')
        form.setError('name', { message: err.message });
      else showApiError(err, form);
    },
  });

  if (role.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (role.isError)
    return (
      <ErrorState
        error={role.error}
        onRetry={() => void role.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  const r = role.data;

  const remove = () =>
    confirm({
      title: t('roles.deleteTitle', { name: r.name }),
      description: t('roles.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/roles/${id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: adminKeys.roles });
          toast.success(t('roles.deleted', { name: r.name }));
          void navigate('/roles', { replace: true });
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <div className="pb-20">
      <Button variant="ghost" size="sm" asChild className="text-muted-foreground -ml-2 mb-2">
        <Link to="/roles">
          <ArrowLeftIcon /> {t('roles.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {r.name}
            {r.isProtected && (
              <Badge>
                <LockIcon /> {t('roles.protected')}
              </Badge>
            )}
          </span>
        }
        description={
          <span className="inline-flex items-center gap-1">
            <UsersIcon className="size-3.5" /> {t('roles.userCount', { count: r.userCount })}
            {r.userCount > 0 && can('users.view') && (
              <Link className="text-primary ml-1 hover:underline" to={`/users?role=${r.id}`}>
                {t('roles.viewUsers')}
              </Link>
            )}
          </span>
        }
        actions={
          can('roles.delete') &&
          !r.isSystem && (
            <Button variant="outline" onClick={remove}>
              <Trash2Icon /> {t('common.delete')}
            </Button>
          )
        }
      />

      {r.isProtected && (
        <div className="border-info/30 bg-info/10 mb-4 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm">
          <InfoIcon className="text-info mt-0.5 size-4 shrink-0" />
          <p>{t('roles.protectedHint')}</p>
        </div>
      )}
      {!r.isProtected && !isOwner && can('roles.edit') && (
        <p className="text-muted-foreground mb-4 text-xs">{t('roles.escalationHint')}</p>
      )}

      <Card className="mb-4 p-4">
        <form
          id="role-edit"
          className="grid gap-4 md:grid-cols-[1fr_2fr]"
          noValidate
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('roles.fields.name')}
            htmlFor="re-name"
            error={form.formState.errors.name?.message}
            required
          >
            <Input disabled={readOnly || r.isSystem} {...form.register('name')} />
          </Field>
          <Field
            label={t('roles.fields.description')}
            htmlFor="re-desc"
            error={form.formState.errors.description?.message}
          >
            <Textarea
              rows={1}
              className="min-h-9"
              disabled={readOnly}
              {...form.register('description')}
            />
          </Field>
        </form>
      </Card>

      <PermissionMatrix
        value={perms}
        onChange={setPerms}
        modules={r.audience === 'CUSTOMER' ? ['portal'] : STAFF_MODULES}
        readOnly={readOnly}
        isGrantable={(key) => isOwner || mine.has(key)}
      />

      <AnimatePresence>
        {dirty && (
          <motion.div
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="bg-popover fixed inset-x-0 bottom-4 z-40 mx-auto flex w-[min(560px,calc(100%-2rem))] items-center gap-3 rounded-xl border px-4 py-3 shadow-lg"
            role="region"
            aria-label={t('common.unsavedChanges')}
          >
            <span className="text-sm font-medium">{t('common.unsavedChanges')}</span>
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPerms(new Set(r.permissions));
                  form.reset({ name: r.name, description: r.description ?? '' });
                }}
              >
                {t('common.discard')}
              </Button>
              <Button size="sm" type="submit" form="role-edit" loading={save.isPending}>
                {t('common.saveChanges')}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {dialog}
    </div>
  );
}
