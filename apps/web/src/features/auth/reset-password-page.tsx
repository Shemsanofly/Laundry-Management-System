import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { passwordSchema } from '@linenflow/shared';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authPost } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { AuthLayout } from './auth-layout';

const baseSchema = z.object({ password: passwordSchema, confirm: z.string() });
type FormValues = z.infer<typeof baseSchema>;

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Keep the token in memory and remove it from the address bar (history, screenshots, referrers).
  const [token] = React.useState(() => params.get('token') ?? '');
  React.useEffect(() => {
    if (window.location.search.includes('token='))
      window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const schema = React.useMemo(
    () =>
      baseSchema.refine((v) => v.password === v.confirm, {
        path: ['confirm'],
        message: t('profile.password.mismatch'),
      }),
    [t],
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { password: '', confirm: '' },
  });
  const onSubmit = form.handleSubmit(async ({ password }) => {
    try {
      await authPost('/auth/password/reset', { token, password });
      toast.success(t('auth.reset.done'));
      void navigate('/login', { replace: true });
    } catch (err) {
      showApiError(err, form);
    }
  });
  const back = (
    <Link to="/login" className="text-primary font-medium hover:underline">
      {t('auth.backToLogin')}
    </Link>
  );
  if (!token) {
    return (
      <AuthLayout
        title={t('auth.reset.invalidTitle')}
        subtitle={t('auth.reset.invalidBody')}
        footer={back}
      >
        <Button asChild className="w-full">
          <Link to="/forgot-password">{t('auth.reset.requestNew')}</Link>
        </Button>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title={t('auth.reset.title')} subtitle={t('auth.passwordPolicy')} footer={back}>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <Field
          label={t('auth.fields.newPassword')}
          htmlFor="password"
          error={form.formState.errors.password?.message}
        >
          <Input type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Field
          label={t('auth.fields.confirmPassword')}
          htmlFor="confirm"
          error={form.formState.errors.confirm?.message}
        >
          <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
        </Field>
        <Button type="submit" size="lg" loading={form.formState.isSubmitting}>
          {t('auth.reset.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
