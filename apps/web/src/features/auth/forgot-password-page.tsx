import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordSchema, type ForgotPasswordInput } from '@linenflow/shared';
import { MailCheckIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authPost } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { AuthLayout } from './auth-layout';
import { LAST_WORKSPACE_KEY } from './auth-context';

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [sent, setSent] = React.useState(false);
  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { workspace: localStorage.getItem(LAST_WORKSPACE_KEY) ?? '', email: '' },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await authPost('/auth/password/forgot', values);
      setSent(true);
    } catch (err) {
      showApiError(err, form);
    }
  });
  const back = (
    <Link to="/login" className="text-primary font-medium hover:underline">
      {t('auth.backToLogin')}
    </Link>
  );
  if (sent) {
    return (
      <AuthLayout title={t('auth.forgot.sentTitle')} footer={back}>
        <div className="bg-card flex gap-3 rounded-lg border p-4 text-sm">
          <MailCheckIcon className="text-primary size-5 shrink-0" />
          <p>{t('auth.forgot.sentBody')}</p>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')} footer={back}>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <Field
          label={t('auth.fields.workspace')}
          htmlFor="workspace"
          error={form.formState.errors.workspace?.message}
        >
          <Input autoCapitalize="none" spellCheck={false} {...form.register('workspace')} />
        </Field>
        <Field
          label={t('auth.fields.email')}
          htmlFor="email"
          error={form.formState.errors.email?.message}
        >
          <Input type="email" autoComplete="email" {...form.register('email')} />
        </Field>
        <Button type="submit" size="lg" loading={form.formState.isSubmitting}>
          {t('auth.forgot.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
