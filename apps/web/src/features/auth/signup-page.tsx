import { zodResolver } from '@hookform/resolvers/zod';
import { signupSchema, type AuthTokenResponse } from '@linenflow/shared';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, authPost } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { AuthLayout } from './auth-layout';
import { useAuth } from './auth-context';

type SignupForm = z.input<typeof signupSchema>;

function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function SignupPage() {
  const { t } = useTranslation();
  const { acceptSession } = useAuth();
  const form = useForm<SignupForm>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      companyName: '',
      workspace: '',
      ownerName: '',
      email: '',
      password: '',
      phone: undefined,
    },
  });
  const slugTouched = React.useRef(false);
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      acceptSession(
        await authPost<AuthTokenResponse>('/auth/signup', {
          ...values,
          phone: values.phone || undefined,
        }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'WORKSPACE_TAKEN')
        form.setError('workspace', { message: t('auth.signup.taken') });
      else showApiError(err, form);
    }
  });

  return (
    <AuthLayout
      title={t('auth.signup.title')}
      subtitle={t('auth.signup.subtitle')}
      footer={
        <>
          {t('auth.signup.haveAccount')}{' '}
          <Link to="/login" className="text-primary font-medium hover:underline">
            {t('auth.login.submit')}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <Field
          label={t('auth.fields.companyName')}
          htmlFor="companyName"
          error={errors.companyName?.message}
          required
        >
          <Input
            autoComplete="organization"
            {...form.register('companyName', {
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                if (!slugTouched.current) form.setValue('workspace', slugify(e.target.value));
              },
            })}
          />
        </Field>
        <Field
          label={t('auth.fields.workspace')}
          htmlFor="workspace"
          error={errors.workspace?.message}
          hint={t('auth.signup.workspaceHint')}
          required
        >
          <Input
            autoCapitalize="none"
            spellCheck={false}
            {...form.register('workspace', { onChange: () => (slugTouched.current = true) })}
          />
        </Field>
        <Field
          label={t('auth.fields.yourName')}
          htmlFor="ownerName"
          error={errors.ownerName?.message}
          required
        >
          <Input autoComplete="name" {...form.register('ownerName')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('auth.fields.email')}
            htmlFor="email"
            error={errors.email?.message}
            required
          >
            <Input type="email" autoComplete="email" {...form.register('email')} />
          </Field>
          <Field label={t('auth.fields.phone')} htmlFor="phone" error={errors.phone?.message}>
            <Input
              type="tel"
              autoComplete="tel"
              placeholder="+255 7XX XXX XXX"
              {...form.register('phone', { setValueAs: (v: string) => v || undefined })}
            />
          </Field>
        </div>
        <Field
          label={t('auth.fields.password')}
          htmlFor="password"
          error={errors.password?.message}
          hint={t('auth.passwordPolicy')}
          required
        >
          <Input type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Button type="submit" size="lg" loading={isSubmitting}>
          {t('auth.signup.submit')}
        </Button>
        <p className="text-muted-foreground text-center text-xs">{t('auth.signup.trialNote')}</p>
      </form>
    </AuthLayout>
  );
}
