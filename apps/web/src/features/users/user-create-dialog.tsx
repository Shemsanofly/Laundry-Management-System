import { zodResolver } from '@hookform/resolvers/zod';
import { userCreateSchema } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CopyIcon, WandSparklesIcon } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys, useBranches, useRoles } from '@/features/admin-queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { UserDto } from '@/lib/types';
import { generatePassword } from '@/lib/utils';
import { BranchPicker } from './branch-picker';
import { RoleSelect } from './role-select';

type FormValues = z.input<typeof userCreateSchema>;

export function UserCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { session } = useAuth();
  const roles = useRoles();
  const branches = useBranches();
  const restricted = !session?.user.allBranches;
  const form = useForm<FormValues>({
    resolver: zodResolver(userCreateSchema),
    defaultValues: {
      name: '',
      email: '',
      phone: null,
      jobTitle: '',
      roleId: '',
      branchIds: restricted ? (session?.user.branchIds ?? []) : [],
      password: generatePassword(),
    },
  });
  const { errors } = form.formState;

  const create = useMutation({
    mutationFn: (values: FormValues) => api<UserDto>('/users', { method: 'POST', body: values }),
    onSuccess: (user) => {
      void qc.invalidateQueries({ queryKey: adminKeys.users });
      void qc.invalidateQueries({ queryKey: ['tenant', 'overview'] });
      toast.success(t('users.created', { name: user.name }), {
        description: t('users.shareCredentials'),
      });
      onOpenChange(false);
      form.reset({
        ...form.getValues(),
        name: '',
        email: '',
        phone: null,
        jobTitle: '',
        password: generatePassword(),
      });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'EMAIL_TAKEN')
        form.setError('email', { message: err.message });
      else showApiError(err, form);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('users.add')}</DialogTitle>
          <DialogDescription>{t('users.addDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="user-create"
          className="grid gap-4"
          noValidate
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('users.fields.name')}
              htmlFor="u-name"
              error={errors.name?.message}
              required
            >
              <Input autoComplete="off" {...form.register('name')} />
            </Field>
            <Field
              label={t('users.fields.jobTitle')}
              htmlFor="u-job"
              error={errors.jobTitle?.message}
            >
              <Input {...form.register('jobTitle')} />
            </Field>
            <Field
              label={t('users.fields.email')}
              htmlFor="u-email"
              error={errors.email?.message}
              required
            >
              <Input type="email" autoComplete="off" {...form.register('email')} />
            </Field>
            <Field label={t('users.fields.phone')} htmlFor="u-phone" error={errors.phone?.message}>
              <Input
                type="tel"
                placeholder="+255 7XX XXX XXX"
                {...form.register('phone', { setValueAs: (v: string) => v || null })}
              />
            </Field>
          </div>
          <Field
            label={t('users.fields.role')}
            htmlFor="u-role"
            error={errors.roleId?.message}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="roleId"
                render={({ field }) => (
                  <RoleSelect
                    roles={roles.data ?? []}
                    value={field.value}
                    onChange={field.onChange}
                    control={control}
                  />
                )}
              />
            )}
          </Field>
          <Controller
            control={form.control}
            name="branchIds"
            render={({ field }) => (
              <BranchPicker
                branches={branches.data ?? []}
                value={field.value ?? []}
                onChange={field.onChange}
                allowAll={!restricted}
              />
            )}
          />
          <Field
            label={t('users.fields.initialPassword')}
            htmlFor="u-password"
            error={errors.password?.message}
            hint={t('users.passwordHint')}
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
          <Button type="submit" form="user-create" loading={create.isPending}>
            {t('users.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
