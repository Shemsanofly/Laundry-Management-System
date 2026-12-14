import { zodResolver } from '@hookform/resolvers/zod';
import {
  platformLoginSchema,
  type PlatformLoginInput,
  type PlatformLoginResponse,
} from '@linenflow/shared';
import { ShieldCheckIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { LogoMark } from '@/components/common/logo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { usePlatformAuth } from './platform-auth';
import { showPlatformError } from './platform-ui';

/** Sign-in errors shown above the form rather than on a field. */
const FORM_ERRORS = [
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'ACCOUNT_DISABLED',
  'RATE_LIMITED',
  'IP_NOT_ALLOWED',
] as const;

function ConsoleAuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-950 px-4 py-10">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-5 flex items-center gap-2">
          <LogoMark className="size-8" />
          <span className="font-semibold">LinenFlow</span>
          <Badge variant="warning" className="ml-auto">
            {t('platform.badge')}
          </Badge>
        </div>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </Card>
    </main>
  );
}

export function LoginPage() {
  const { t } = useTranslation();
  const { login, signOutReason } = usePlatformAuth();
  const [step, setStep] = React.useState<PlatformLoginResponse | null>(null);
  const [formError, setFormError] = React.useState<string | null>(() =>
    signOutReason ? t(`platform.login.signedOut.${signOutReason}`) : null,
  );
  const form = useForm<PlatformLoginInput>({
    resolver: zodResolver(platformLoginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      setStep(await login(values.email, values.password));
    } catch (err) {
      if (err instanceof ApiError && (FORM_ERRORS as readonly string[]).includes(err.code)) {
        setFormError(t(`platform.login.errors.${err.code}`));
        form.setValue('password', '');
      } else showPlatformError(err, form);
    }
  });

  if (step)
    return (
      <CodeStep
        step={step}
        onRestart={(message) => {
          setStep(null);
          form.setValue('password', '');
          setFormError(message);
        }}
      />
    );

  return (
    <ConsoleAuthLayout title={t('platform.login.title')} subtitle={t('platform.login.subtitle')}>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {formError && (
          <p
            role="alert"
            className="border-destructive/30 bg-destructive/8 text-destructive rounded-md border px-3 py-2 text-sm"
          >
            {formError}
          </p>
        )}
        <Field label={t('platform.login.email')} htmlFor="p-email" error={errors.email?.message}>
          <Input
            type="email"
            autoComplete="username"
            inputMode="email"
            {...form.register('email')}
          />
        </Field>
        <Field
          label={t('platform.login.password')}
          htmlFor="p-password"
          error={errors.password?.message}
        >
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <Button type="submit" size="lg" loading={isSubmitting}>
          {t('platform.login.submit')}
        </Button>
        <p className="text-muted-foreground text-xs">{t('platform.login.notice')}</p>
      </form>
    </ConsoleAuthLayout>
  );
}

const codeFormSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

function CodeStep({
  step,
  onRestart,
}: {
  step: PlatformLoginResponse;
  onRestart: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const { verify } = usePlatformAuth();
  const form = useForm<z.infer<typeof codeFormSchema>>({
    resolver: zodResolver(codeFormSchema),
    defaultValues: { code: '' },
  });
  const onSubmit = form.handleSubmit(async ({ code }) => {
    try {
      await verify(step.challengeToken, code);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CHALLENGE_EXPIRED') {
        onRestart(t('platform.login.errors.CHALLENGE_EXPIRED'));
        return;
      }
      if (err instanceof ApiError && (FORM_ERRORS as readonly string[]).includes(err.code)) {
        onRestart(t(`platform.login.errors.${err.code}`));
        return;
      }
      form.setError('code', {
        message: err instanceof ApiError ? err.message : t('errors.generic'),
      });
      form.setValue('code', '');
    }
  });
  const setup = step.step === 'setupRequired' ? step : null;
  return (
    <ConsoleAuthLayout
      title={t(setup ? 'platform.login.setupTitle' : 'platform.login.codeTitle')}
      subtitle={t(setup ? 'platform.login.setupSubtitle' : 'platform.login.codeSubtitle')}
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {setup ? (
          <div className="grid gap-3">
            <img
              src={setup.qrCodeDataUrl}
              alt={t('platform.login.qrAlt')}
              className="mx-auto size-44 rounded-md border bg-white p-2"
            />
            <div className="grid gap-1">
              <span className="text-muted-foreground text-xs">
                {t('platform.login.secretLabel')}
              </span>
              <code
                data-testid="totp-secret"
                className="bg-muted break-all rounded-md px-2 py-1.5 font-mono text-sm tracking-wider"
              >
                {setup.secret}
              </code>
            </div>
          </div>
        ) : (
          <div className="bg-accent text-accent-foreground mx-auto flex size-12 items-center justify-center rounded-full">
            <ShieldCheckIcon className="size-6" />
          </div>
        )}
        <Field
          label={t('platform.login.code')}
          htmlFor="p-code"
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
          {t(setup ? 'platform.login.finishSetup' : 'platform.login.verify')}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onRestart(null)}>
          {t('common.back')}
        </Button>
      </form>
    </ConsoleAuthLayout>
  );
}
