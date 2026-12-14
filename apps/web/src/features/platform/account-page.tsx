import { zodResolver } from '@hookform/resolvers/zod';
import { changePasswordSchema, type ChangePasswordInput } from '@linenflow/shared';
import { useMutation } from '@tanstack/react-query';
import { LogOutIcon } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import { DetailRow, Section, showPlatformError } from './platform-ui';

export function AccountPage() {
  const { t } = useTranslation();
  const { session, logout } = usePlatformAuth();
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const { errors } = form.formState;
  const change = useMutation({
    mutationFn: (body: ChangePasswordInput) =>
      platformApi<void>('/auth/password/change', { method: 'POST', body }),
    onSuccess: () => {
      form.reset();
      toast.success(t('platform.account.passwordChanged'));
    },
    onError: (err) => showPlatformError(err, form),
  });
  const op = session?.operator;

  return (
    <>
      <PageHeader title={t('platform.account.title')} />
      <div className="grid max-w-2xl gap-4">
        {op && (
          <Section title={t('platform.account.profile')}>
            <dl>
              <DetailRow label={t('platform.operators.name')}>{op.name}</DetailRow>
              <DetailRow label={t('platform.login.email')}>{op.email}</DetailRow>
              <DetailRow label={t('platform.operators.role')}>
                {t(`platform.roles.${op.role}`)}
              </DetailRow>
              <DetailRow label={t('platform.account.twoFactor')}>
                <Badge variant="info">{t('platform.operators.twoFactorOn')}</Badge>
              </DetailRow>
            </dl>
          </Section>
        )}
        <Section
          title={t('platform.account.changePassword')}
          description={t('platform.account.changePasswordHint')}
        >
          <form
            noValidate
            className="grid gap-4"
            onSubmit={form.handleSubmit((v) => change.mutate(v))}
          >
            <Field
              label={t('platform.account.currentPassword')}
              htmlFor="acc-current"
              error={errors.currentPassword?.message}
              required
            >
              <Input
                type="password"
                autoComplete="current-password"
                {...form.register('currentPassword')}
              />
            </Field>
            <Field
              label={t('platform.account.newPassword')}
              htmlFor="acc-new"
              error={errors.newPassword?.message}
              required
            >
              <Input
                type="password"
                autoComplete="new-password"
                {...form.register('newPassword')}
              />
            </Field>
            <div>
              <Button type="submit" loading={change.isPending}>
                {t('platform.account.changePassword')}
              </Button>
            </div>
          </form>
        </Section>
        <Section title={t('auth.signOut')} description={t('platform.account.signOutHint')}>
          <div>
            <Button variant="outline" onClick={() => void logout()}>
              <LogOutIcon /> {t('auth.signOut')}
            </Button>
          </div>
        </Section>
      </div>
    </>
  );
}
