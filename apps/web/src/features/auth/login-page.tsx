import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, twoFactorCodeSchema, type LoginInput } from '@linenflow/shared';
import { ShieldCheckIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { AuthLayout } from './auth-layout';
import { LAST_WORKSPACE_KEY, SIGN_OUT_REASON_KEY, useAuth } from './auth-context';

export function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const [challenge, setChallenge] = React.useState<string | null>(null);
  // Shown once when the app signed this person out, e.g. the laundry's plan dropped the portal.
  const [formError, setFormError] = React.useState<string | null>(() =>
    sessionStorage.getItem(SIGN_OUT_REASON_KEY) === 'PORTAL_NOT_AVAILABLE'
      ? t('auth.errors.PORTAL_NOT_AVAILABLE')
      : null,
  );
  React.useEffect(() => sessionStorage.removeItem(SIGN_OUT_REASON_KEY), []);
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      workspace: localStorage.getItem(LAST_WORKSPACE_KEY) ?? '',
      email: '',
      password: '',
    },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await login(values);
      if ('twoFactorRequired' in res) setChallenge(res.challengeToken);
    } catch (err) {
      if (
        err instanceof ApiError &&
        [
          'INVALID_CREDENTIALS',
          'ACCOUNT_LOCKED',
          'ACCOUNT_DISABLED',
          'TENANT_SUSPENDED',
          'RATE_LIMITED',
          'PORTAL_NOT_AVAILABLE',
        ].includes(err.code)
      ) {
        setFormError(t(`auth.errors.${err.code}`));
        form.setValue('password', '');
      } else showApiError(err, form);
    }
  });

  if (challenge)
    return <TwoFactorStep challengeToken={challenge} onBack={() => setChallenge(null)} />;

  return (
    <AuthLayout
      title={t('auth.login.title')}
      subtitle={t('auth.login.subtitle')}
      footer={
        <>
          {t('auth.login.noAccount')}{' '}
          <Link to="/signup" className="text-primary font-medium hover:underline">
            {t('auth.login.createWorkspace')}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {formError && (
          <p
            role="alert"
            className="border-destructive/30 bg-destructive/8 text-destructive rounded-md border px-3 py-2 text-sm"
          >
            {formError}
          </p>
        )}
        <Field
          label={t('auth.fields.workspace')}
          htmlFor="workspace"
          error={errors.workspace?.message}
          hint={t('auth.fields.workspaceHint')}
        >
          <Input
            autoComplete="organization"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="zanzibar-linen"
            {...form.register('workspace')}
          />
        </Field>
        <Field label={t('auth.fields.email')} htmlFor="email" error={errors.email?.message}>
          <Input
            type="email"
            autoComplete="username"
            inputMode="email"
            {...form.register('email')}
          />
        </Field>
        <Field
          label={t('auth.fields.password')}
          htmlFor="password"
          error={errors.password?.message}
        >
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <div className="-mt-1 text-right">
          <Link to="/forgot-password" className="text-primary text-sm hover:underline">
            {t('auth.login.forgot')}
          </Link>
        </div>
        <Button type="submit" size="lg" loading={isSubmitting}>
          {t('auth.login.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

function TwoFactorStep({ challengeToken, onBack }: { challengeToken: string; onBack: () => void }) {
  const { t } = useTranslation();
  const { completeTwoFactor } = useAuth();
  const form = useForm<z.input<typeof twoFactorCodeSchema>>({
    resolver: zodResolver(twoFactorCodeSchema),
    defaultValues: { code: '' },
  });
  const onSubmit = form.handleSubmit(async ({ code }) => {
    try {
      await completeTwoFactor(challengeToken, code);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CHALLENGE_EXPIRED') {
        onBack();
        return;
      }
      form.setError('code', {
        message: err instanceof ApiError ? err.message : t('errors.generic'),
      });
      form.setValue('code', '');
    }
  });
  return (
    <AuthLayout title={t('auth.twoFactor.title')} subtitle={t('auth.twoFactor.subtitle')}>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <div className="bg-accent text-accent-foreground mx-auto flex size-12 items-center justify-center rounded-full">
          <ShieldCheckIcon className="size-6" />
        </div>
        <Field
          label={t('auth.twoFactor.code')}
          htmlFor="code"
          error={form.formState.errors.code?.message}
        >
          <Input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            className="tabular h-12 text-center text-xl tracking-[0.5em]"
            {...form.register('code')}
          />
        </Field>
        <Button type="submit" size="lg" loading={form.formState.isSubmitting}>
          {t('auth.twoFactor.verify')}
        </Button>
        <Button type="button" variant="ghost" onClick={onBack}>
          {t('common.back')}
        </Button>
      </form>
    </AuthLayout>
  );
}
