import { zodResolver } from '@hookform/resolvers/zod';
import {
  portalUserCreateSchema,
  portalUserPasswordSchema,
  type CustomerDto,
  type PortalUserCreateInput,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRoundIcon, MonitorSmartphoneIcon, PlusIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { EmptyState, ErrorState } from '@/components/common/states';
import { UserStatusBadge } from '@/components/common/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useRoles } from '@/features/admin-queries';
import { useAuth } from '@/features/auth/auth-context';
import { serviceDeskKeys } from '@/features/portal/queries';
import type { PortalUserDto } from '@/features/portal/types';
import { useFormatters } from '@/hooks/use-formatters';
import { LANGUAGES } from '@/i18n';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

const DEFAULT_ROLE = '__default';

function AddPortalUserDialog({
  customer,
  open,
  onClose,
}: {
  customer: CustomerDto;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const roles = useRoles();
  const portalRoles = (roles.data ?? []).filter((r) => r.audience === 'CUSTOMER');
  const form = useForm<PortalUserCreateInput>({
    resolver: zodResolver(portalUserCreateSchema),
    defaultValues: { name: '', email: '', jobTitle: '', password: '', locale: 'en' },
  });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (open) form.reset({ name: '', email: '', jobTitle: '', password: '', locale: 'en' });
  }, [open, form]);
  const create = useMutation({
    mutationFn: (body: PortalUserCreateInput) =>
      api<PortalUserDto>(`/customers/${customer.id}/portal-users`, { method: 'POST', body }),
    onSuccess: (u) => {
      void qc.invalidateQueries({ queryKey: serviceDeskKeys.portalUsers(customer.id) });
      toast.success(t('customers.portal.created', { name: u.name }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('customers.portal.addTitle')}</DialogTitle>
          <DialogDescription>
            {t('customers.portal.addDescription', { customer: customer.name })}
          </DialogDescription>
        </DialogHeader>
        <form
          id="portal-user"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('customers.portal.fields.name')}
              htmlFor="pu-name"
              error={errors.name?.message}
              required
            >
              <Input autoComplete="off" {...form.register('name')} />
            </Field>
            <Field
              label={t('customers.portal.fields.jobTitle')}
              htmlFor="pu-title"
              error={errors.jobTitle?.message}
            >
              <Input {...form.register('jobTitle')} />
            </Field>
          </div>
          <Field
            label={t('customers.portal.fields.email')}
            htmlFor="pu-email"
            error={errors.email?.message}
            required
          >
            <Input type="email" autoComplete="off" {...form.register('email')} />
          </Field>
          <Field
            label={t('customers.portal.fields.password')}
            htmlFor="pu-password"
            error={errors.password?.message}
            hint={t('customers.portal.passwordHint')}
            required
          >
            <Input type="password" autoComplete="new-password" {...form.register('password')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('customers.portal.fields.language')} htmlFor="pu-locale">
              {(control) => (
                <Controller
                  control={form.control}
                  name="locale"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LANGUAGES.map((l) => (
                          <SelectItem key={l.code} value={l.code}>
                            {l.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            {portalRoles.length > 1 && (
              <Field
                label={t('customers.portal.fields.role')}
                htmlFor="pu-role"
                error={errors.roleId?.message}
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="roleId"
                    render={({ field }) => (
                      <Select
                        value={field.value ?? DEFAULT_ROLE}
                        onValueChange={(v) => field.onChange(v === DEFAULT_ROLE ? undefined : v)}
                      >
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={DEFAULT_ROLE}>
                            {t('customers.portal.defaultRole')}
                          </SelectItem>
                          {portalRoles.map((r) => (
                            <SelectItem key={r.id} value={r.id}>
                              {r.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
            )}
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="portal-user" loading={create.isPending}>
            {t('customers.portal.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type PasswordValues = z.input<typeof portalUserPasswordSchema>;

function ResetPasswordDialog({
  customerId,
  user,
  onClose,
}: {
  customerId: string;
  user: PortalUserDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const form = useForm<PasswordValues>({
    resolver: zodResolver(portalUserPasswordSchema),
    defaultValues: { password: '' },
  });
  React.useEffect(() => {
    if (user) form.reset({ password: '' });
  }, [user, form]);
  const reset = useMutation({
    mutationFn: (body: PasswordValues) =>
      api(`/customers/${customerId}/portal-users/${user!.id}/reset-password`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success(t('customers.portal.passwordReset', { name: user?.name ?? '' }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={Boolean(user)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('customers.portal.resetTitle', { name: user?.name ?? '' })}</DialogTitle>
          <DialogDescription>{t('customers.portal.resetDescription')}</DialogDescription>
        </DialogHeader>
        <form id="portal-password" noValidate onSubmit={form.handleSubmit((v) => reset.mutate(v))}>
          <Field
            label={t('customers.portal.fields.newPassword')}
            htmlFor="pu-new-password"
            error={form.formState.errors.password?.message}
            hint={t('customers.portal.passwordHint')}
            required
          >
            <Input type="password" autoComplete="new-password" {...form.register('password')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="portal-password" loading={reset.isPending}>
            {t('customers.portal.setPassword')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The people at this customer who can sign in to the customer portal. */
export function CustomerPortalTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [adding, setAdding] = React.useState(false);
  const [resetting, setResetting] = React.useState<PortalUserDto | null>(null);
  const canCreate = can('users.create');
  const canEdit = can('users.edit');
  const users = useQuery({
    queryKey: serviceDeskKeys.portalUsers(customer.id),
    queryFn: () => api<PortalUserDto[]>(`/customers/${customer.id}/portal-users`),
  });

  const setStatus = (u: PortalUserDto, status: 'ACTIVE' | 'DISABLED') =>
    confirm({
      title:
        status === 'DISABLED'
          ? t('customers.portal.disableTitle', { name: u.name })
          : t('customers.portal.enableTitle', { name: u.name }),
      description:
        status === 'DISABLED'
          ? t('customers.portal.disableDescription')
          : t('customers.portal.enableDescription'),
      destructive: status === 'DISABLED',
      confirmLabel:
        status === 'DISABLED' ? t('customers.portal.disable') : t('customers.portal.enable'),
      onConfirm: async () => {
        try {
          await api(`/customers/${customer.id}/portal-users/${u.id}`, {
            method: 'PATCH',
            body: { status },
          });
          void qc.invalidateQueries({ queryKey: serviceDeskKeys.portalUsers(customer.id) });
          toast.success(
            status === 'DISABLED'
              ? t('customers.portal.disabled', { name: u.name })
              : t('customers.portal.enabled', { name: u.name }),
          );
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="text-muted-foreground flex-1 text-sm">{t('customers.portal.intro')}</p>
        {canCreate && (
          <Button onClick={() => setAdding(true)} disabled={!customer.isActive}>
            <PlusIcon /> {t('customers.portal.add')}
          </Button>
        )}
      </div>
      {users.isError ? (
        <ErrorState error={users.error} onRetry={() => void users.refetch()} />
      ) : !users.data ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : users.data.length === 0 ? (
        <EmptyState
          icon={MonitorSmartphoneIcon}
          title={t('customers.portal.empty')}
          description={t('customers.portal.emptyDescription')}
          className="bg-card rounded-xl border"
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {users.data.map((u) => (
            <Card key={u.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{u.name}</p>
                  <p className="text-muted-foreground truncate text-sm">{u.email}</p>
                  {u.jobTitle && <p className="text-muted-foreground text-xs">{u.jobTitle}</p>}
                </div>
                <UserStatusBadge status={u.status} />
              </div>
              <p className="text-muted-foreground text-xs">
                {u.role.name}
                {' · '}
                {u.lastLoginAt
                  ? t('customers.portal.lastLogin', { when: f.relative(u.lastLoginAt) })
                  : t('customers.portal.neverSignedIn')}
              </p>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setResetting(u)}>
                    <KeyRoundIcon /> {t('customers.portal.resetPassword')}
                  </Button>
                  {u.status === 'DISABLED' ? (
                    <Button variant="outline" size="sm" onClick={() => void setStatus(u, 'ACTIVE')}>
                      {t('customers.portal.enable')}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      onClick={() => void setStatus(u, 'DISABLED')}
                    >
                      {t('customers.portal.disable')}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <AddPortalUserDialog customer={customer} open={adding} onClose={() => setAdding(false)} />
      <ResetPasswordDialog
        customerId={customer.id}
        user={resetting}
        onClose={() => setResetting(null)}
      />
      {dialog}
    </div>
  );
}
