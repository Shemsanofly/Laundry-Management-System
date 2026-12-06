import { zodResolver } from '@hookform/resolvers/zod';
import {
  changePasswordSchema,
  profileUpdateSchema,
  type ChangePasswordInput,
  type MeResponse,
} from '@linenflow/shared';
import { useMutation } from '@tanstack/react-query';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { api, updateSessionProfile } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { NotificationPrefsCard } from '@/features/notifications/notification-prefs-card';
import { SessionsCard } from './sessions-card';
import { TwoFactorCard } from './two-factor-card';

const TABS = ['account', 'security'] as const;
type Tab = (typeof TABS)[number];
type ProfileValues = z.input<typeof profileUpdateSchema>;

export function ProfilePage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'account';
  return (
    <>
      <PageHeader title={t('profile.title')} description={t('profile.description')} />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-5">
          <TabsTrigger value="account">{t('profile.tabs.account')}</TabsTrigger>
          <TabsTrigger value="security">{t('profile.tabs.security')}</TabsTrigger>
        </TabsList>
        <TabsContent value="account" className="grid max-w-2xl gap-5">
          <AccountCard />
          <NotificationPrefsCard />
        </TabsContent>
        <TabsContent value="security" className="grid max-w-2xl gap-5">
          <ChangePasswordCard />
          <TwoFactorCard />
          <SessionsCard />
        </TabsContent>
      </Tabs>
    </>
  );
}

function AccountCard() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const user = session?.user;
  const defaults = React.useMemo<ProfileValues>(
    () => ({ name: user?.name ?? '', phone: user?.phone ?? null }),
    [user?.name, user?.phone],
  );
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileUpdateSchema),
    defaultValues: defaults,
  });
  React.useEffect(() => form.reset(defaults), [defaults, form]);
  const save = useMutation({
    mutationFn: (values: ProfileValues) =>
      api<MeResponse>('/auth/me', { method: 'PATCH', body: values }),
    onSuccess: (me) => {
      updateSessionProfile(me);
      toast.success(t('profile.saved'));
    },
    onError: (err) => showApiError(err, form),
  });
  if (!user || !session) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.account.title')}</CardTitle>
        <CardDescription>{t('profile.account.description')}</CardDescription>
      </CardHeader>
      <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('profile.account.name')}
            htmlFor="p-name"
            error={form.formState.errors.name?.message}
            required
          >
            <Input autoComplete="name" {...form.register('name')} />
          </Field>
          <Field
            label={t('profile.account.phone')}
            htmlFor="p-phone"
            error={form.formState.errors.phone?.message}
          >
            <Input
              type="tel"
              autoComplete="tel"
              {...form.register('phone', { setValueAs: (v: string | null) => v || null })}
            />
          </Field>
          <Field
            label={t('profile.account.email')}
            htmlFor="p-email"
            hint={t('profile.account.emailHint')}
          >
            <Input value={user.email} readOnly disabled />
          </Field>
          <Field label={t('profile.account.role')} htmlFor="p-role">
            <Input value={user.role.name} readOnly disabled />
          </Field>
        </CardContent>
        <CardFooter className="justify-end border-t pt-4">
          <Button type="submit" disabled={!form.formState.isDirty} loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function ChangePasswordCard() {
  const { t } = useTranslation();
  const form = useForm<ChangePasswordInput & { confirm: string }>({
    resolver: zodResolver(
      changePasswordSchema
        .extend({ confirm: changePasswordSchema.shape.newPassword })
        .refine((v) => v.confirm === v.newPassword, {
          path: ['confirm'],
          message: t('profile.password.mismatch'),
        }),
    ),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const change = useMutation({
    mutationFn: ({ currentPassword, newPassword }: ChangePasswordInput) =>
      api('/auth/password/change', { method: 'POST', body: { currentPassword, newPassword } }),
    onSuccess: () => {
      toast.success(t('profile.password.changed'), {
        description: t('profile.password.otherSessionsSignedOut'),
      });
      form.reset();
    },
    onError: (err) => showApiError(err, form),
  });
  const { errors } = form.formState;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.password.title')}</CardTitle>
        <CardDescription>{t('profile.password.description')}</CardDescription>
      </CardHeader>
      <form noValidate onSubmit={form.handleSubmit((v) => change.mutate(v))}>
        <CardContent className="grid gap-4">
          <Field
            label={t('profile.password.current')}
            htmlFor="pw-current"
            error={errors.currentPassword?.message}
            required
          >
            <Input
              type="password"
              autoComplete="current-password"
              {...form.register('currentPassword')}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('profile.password.new')}
              htmlFor="pw-new"
              error={errors.newPassword?.message}
              hint={t('auth.passwordPolicy')}
              required
            >
              <Input
                type="password"
                autoComplete="new-password"
                {...form.register('newPassword')}
              />
            </Field>
            <Field
              label={t('profile.password.confirm')}
              htmlFor="pw-confirm"
              error={errors.confirm?.message}
              required
            >
              <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
            </Field>
          </div>
        </CardContent>
        <CardFooter className="justify-end border-t pt-4">
          <Button type="submit" loading={change.isPending}>
            {t('profile.password.submit')}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
