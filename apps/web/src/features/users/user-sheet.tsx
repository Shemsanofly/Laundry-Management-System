import { zodResolver } from '@hookform/resolvers/zod';
import { adminResetPasswordSchema, userUpdateSchema } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BanIcon,
  CheckCircle2Icon,
  CopyIcon,
  KeyRoundIcon,
  LockOpenIcon,
  MoreHorizontalIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  Trash2Icon,
  WandSparklesIcon,
} from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { ErrorState } from '@/components/common/states';
import { UserStatusBadge } from '@/components/common/status-badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys, useBranches, useRoles } from '@/features/admin-queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { UserDto } from '@/lib/types';
import { generatePassword, initials } from '@/lib/utils';
import { BranchPicker } from './branch-picker';
import { RoleSelect } from './role-select';

type EditValues = z.input<typeof userUpdateSchema>;

export function UserSheet({ userId, onClose }: { userId: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Sheet open={Boolean(userId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-lg" aria-describedby={undefined}>
        {userId ? (
          <UserSheetBody userId={userId} onClose={onClose} />
        ) : (
          <SheetTitle className="sr-only">{t('users.title')}</SheetTitle>
        )}
      </SheetContent>
    </Sheet>
  );
}

function UserSheetBody({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can, session } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [resetOpen, setResetOpen] = React.useState(false);
  const user = useQuery({
    queryKey: [...adminKeys.users, 'detail', userId],
    queryFn: () => api<UserDto>(`/users/${userId}`),
  });
  const roles = useRoles();
  const branches = useBranches();
  const isSelf = session?.user.id === userId;
  const canEdit =
    can('users.edit') && !(user.data?.role.isProtected && session?.user.role.key !== 'owner');

  const form = useForm<EditValues>({ resolver: zodResolver(userUpdateSchema) });
  const { errors, isDirty } = form.formState;
  React.useEffect(() => {
    if (user.data) {
      form.reset({
        name: user.data.name,
        phone: user.data.phone,
        jobTitle: user.data.jobTitle ?? '',
        roleId: user.data.role.id,
        branchIds: user.data.branches.map((b) => b.id),
      });
    }
  }, [user.data, form]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: adminKeys.users });
    void qc.invalidateQueries({ queryKey: ['tenant', 'overview'] });
  };

  const update = useMutation({
    mutationFn: (body: EditValues) => api<UserDto>(`/users/${userId}`, { method: 'PATCH', body }),
    onSuccess: (u) => {
      toast.success(t('users.saved', { name: u.name }));
      refresh();
    },
    onError: (err) => showApiError(err, form),
  });

  const action = (path: string, method: 'POST' | 'DELETE' | 'PATCH', body?: unknown) =>
    api(`/users/${userId}${path}`, { method, body });

  if (user.isPending) {
    return (
      <div className="grid gap-4 p-6">
        <SheetTitle className="sr-only">{t('common.loading')}</SheetTitle>
        <Skeleton className="h-12 w-48" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (user.isError) {
    return (
      <>
        <SheetTitle className="sr-only">{t('errors.loadFailed')}</SheetTitle>
        <ErrorState error={user.error} onRetry={() => void user.refetch()} />
      </>
    );
  }
  const u = user.data;

  const toggleStatus = () => {
    const next = u.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED';
    confirm({
      title:
        next === 'DISABLED'
          ? t('users.disableTitle', { name: u.name })
          : t('users.enableTitle', { name: u.name }),
      description: next === 'DISABLED' ? t('users.disableDescription') : undefined,
      destructive: next === 'DISABLED',
      confirmLabel: next === 'DISABLED' ? t('users.disable') : t('users.enable'),
      onConfirm: async () => {
        try {
          await action('', 'PATCH', { status: next });
          toast.success(
            next === 'DISABLED'
              ? t('users.disabled', { name: u.name })
              : t('users.enabled', { name: u.name }),
          );
          refresh();
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });
  };

  const remove = () =>
    confirm({
      title: t('users.deleteTitle', { name: u.name }),
      description: t('users.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await action('', 'DELETE');
          toast.success(t('users.deleted', { name: u.name }));
          refresh();
          onClose();
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  const unlock = async () => {
    try {
      await action('/unlock', 'POST');
      toast.success(t('users.unlocked', { name: u.name }));
      refresh();
    } catch (err) {
      showApiError(err);
    }
  };

  return (
    <>
      <SheetHeader>
        <div className="flex items-start gap-3 pr-8">
          <Avatar className="size-11">
            <AvatarFallback>{initials(u.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate">{u.name}</SheetTitle>
            <SheetDescription className="truncate">{u.email}</SheetDescription>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <UserStatusBadge status={u.status} locked={u.isLocked} />
              <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                {u.twoFactorEnabled ? (
                  <ShieldCheckIcon className="text-success size-3.5" />
                ) : (
                  <ShieldOffIcon className="size-3.5" />
                )}
                {u.twoFactorEnabled ? t('users.twoFactorOn') : t('users.twoFactorOff')}
              </span>
            </div>
          </div>
          {canEdit && !isSelf && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t('common.moreActions')}>
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setResetOpen(true)}>
                  <KeyRoundIcon /> {t('users.resetPassword')}
                </DropdownMenuItem>
                {u.isLocked && (
                  <DropdownMenuItem onSelect={() => void unlock()}>
                    <LockOpenIcon /> {t('users.unlock')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={toggleStatus}>
                  {u.status === 'DISABLED' ? <CheckCircle2Icon /> : <BanIcon />}
                  {u.status === 'DISABLED' ? t('users.enable') : t('users.disable')}
                </DropdownMenuItem>
                {can('users.delete') && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={remove}>
                      <Trash2Icon /> {t('common.delete')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </SheetHeader>
      <SheetBody>
        <dl className="mb-5 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs">{t('users.fields.lastLogin')}</dt>
            <dd className="tabular">
              {u.lastLoginAt ? f.dateTime(u.lastLoginAt) : t('users.never')}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">{t('users.fields.created')}</dt>
            <dd className="tabular">{f.date(u.createdAt)}</dd>
          </div>
        </dl>
        {isSelf && (
          <p className="bg-muted text-muted-foreground mb-4 rounded-md px-3 py-2 text-xs">
            {t('users.selfHint')}
          </p>
        )}
        <form
          id="user-edit"
          className="grid gap-4"
          noValidate
          onSubmit={form.handleSubmit((v) => update.mutate(v))}
        >
          <fieldset disabled={!canEdit} className="grid gap-4">
            <Field
              label={t('users.fields.name')}
              htmlFor="ue-name"
              error={errors.name?.message}
              required
            >
              <Input {...form.register('name')} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('users.fields.jobTitle')}
                htmlFor="ue-job"
                error={errors.jobTitle?.message}
              >
                <Input {...form.register('jobTitle')} />
              </Field>
              <Field
                label={t('users.fields.phone')}
                htmlFor="ue-phone"
                error={errors.phone?.message}
              >
                <Input
                  type="tel"
                  {...form.register('phone', { setValueAs: (v: string | null) => v || null })}
                />
              </Field>
            </div>
            <Field
              label={t('users.fields.role')}
              htmlFor="ue-role"
              error={errors.roleId?.message}
              hint={isSelf ? t('users.selfRoleHint') : undefined}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="roleId"
                  render={({ field }) =>
                    u.role.isProtected || isSelf ? (
                      <Input value={u.role.name} readOnly disabled {...control} />
                    ) : (
                      <RoleSelect
                        roles={roles.data ?? []}
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        control={control}
                      />
                    )
                  }
                />
              )}
            </Field>
            {!u.role.isProtected && (
              <Controller
                control={form.control}
                name="branchIds"
                render={({ field }) => (
                  <BranchPicker
                    branches={branches.data ?? []}
                    value={field.value ?? []}
                    onChange={field.onChange}
                    allowAll={Boolean(session?.user.allBranches)}
                  />
                )}
              />
            )}
          </fieldset>
        </form>
      </SheetBody>
      {canEdit && (
        <>
          <Separator />
          <SheetFooter>
            <Button
              variant="outline"
              disabled={!isDirty || update.isPending}
              onClick={() => user.data && form.reset()}
            >
              {t('common.discard')}
            </Button>
            <Button type="submit" form="user-edit" disabled={!isDirty} loading={update.isPending}>
              {t('common.saveChanges')}
            </Button>
          </SheetFooter>
        </>
      )}
      <ResetPasswordDialog user={u} open={resetOpen} onOpenChange={setResetOpen} />
      {dialog}
    </>
  );
}

function ResetPasswordDialog({
  user,
  open,
  onOpenChange,
}: {
  user: UserDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const form = useForm<{ password: string }>({
    resolver: zodResolver(adminResetPasswordSchema),
    defaultValues: { password: generatePassword() },
  });
  const reset = useMutation({
    mutationFn: (body: { password: string }) =>
      api(`/users/${user.id}/reset-password`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('users.passwordReset', { name: user.name }), {
        description: t('users.passwordResetHint'),
      });
      onOpenChange(false);
      form.reset({ password: generatePassword() });
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('users.resetPasswordTitle', { name: user.name })}</DialogTitle>
          <DialogDescription>{t('users.resetPasswordDescription')}</DialogDescription>
        </DialogHeader>
        <form id="reset-pw" noValidate onSubmit={form.handleSubmit((v) => reset.mutate(v))}>
          <Field
            label={t('users.fields.newPassword')}
            htmlFor="rp-password"
            error={form.formState.errors.password?.message}
            required
          >
            {(control) => (
              <div className="flex gap-2">
                <Input
                  className="font-mono"
                  autoComplete="new-password"
                  {...control}
                  {...form.register('password')}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('users.generatePassword')}
                  onClick={() =>
                    form.setValue('password', generatePassword(), { shouldValidate: true })
                  }
                >
                  <WandSparklesIcon />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('common.copy')}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(form.getValues('password'))
                      .then(() => toast.success(t('common.copied')))
                  }
                >
                  <CopyIcon />
                </Button>
              </div>
            )}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="reset-pw" loading={reset.isPending}>
            {t('users.resetPassword')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
