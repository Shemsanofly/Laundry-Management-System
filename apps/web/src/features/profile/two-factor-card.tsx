import { zodResolver } from '@hookform/resolvers/zod';
import { twoFactorCodeSchema, twoFactorDisableSchema } from '@linenflow/shared';
import { useMutation } from '@tanstack/react-query';
import { CopyIcon, ShieldCheckIcon, ShieldOffIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Field } from '@/components/common/form-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

interface SetupData {
  otpauthUrl: string;
  qrCodeDataUrl: string;
  secret: string;
}

export function TwoFactorCard() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [setupOpen, setSetupOpen] = React.useState(false);
  const [disableOpen, setDisableOpen] = React.useState(false);
  const enabled = Boolean(session?.user.twoFactorEnabled);
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>{t('profile.twoFactor.title')}</CardTitle>
            <CardDescription>{t('profile.twoFactor.description')}</CardDescription>
          </div>
          {enabled ? (
            <Badge variant="success">
              <ShieldCheckIcon /> {t('profile.twoFactor.on')}
            </Badge>
          ) : (
            <Badge variant="secondary">
              <ShieldOffIcon /> {t('profile.twoFactor.off')}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {enabled ? (
          <Button variant="outline" onClick={() => setDisableOpen(true)}>
            {t('profile.twoFactor.disable')}
          </Button>
        ) : (
          <Button onClick={() => setSetupOpen(true)}>
            <ShieldCheckIcon /> {t('profile.twoFactor.enable')}
          </Button>
        )}
      </CardContent>
      {setupOpen && <SetupDialog onClose={() => setSetupOpen(false)} />}
      {disableOpen && <DisableDialog onClose={() => setDisableOpen(false)} />}
    </Card>
  );
}

function SetupDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { reloadSession } = useAuth();
  const form = useForm<{ code: string }>({
    resolver: zodResolver(twoFactorCodeSchema),
    defaultValues: { code: '' },
  });
  const setup = useMutation({
    mutationFn: () => api<SetupData>('/auth/2fa/setup', { method: 'POST' }),
    onError: (err) => showApiError(err),
  });
  const { mutate: start } = setup;
  React.useEffect(() => start(), [start]);
  const enable = useMutation({
    mutationFn: (v: { code: string }) => api('/auth/2fa/enable', { method: 'POST', body: v }),
    onSuccess: async () => {
      await reloadSession();
      toast.success(t('profile.twoFactor.enabled'));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('profile.twoFactor.setupTitle')}</DialogTitle>
          <DialogDescription>{t('profile.twoFactor.setupDescription')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3">
          {setup.data ? (
            <img
              src={setup.data.qrCodeDataUrl}
              alt={t('profile.twoFactor.qrAlt')}
              className="size-48 rounded-lg border bg-white p-2"
            />
          ) : (
            <div className="bg-muted size-48 animate-pulse rounded-lg" />
          )}
          {setup.data && (
            <div className="w-full text-center">
              <p className="text-muted-foreground mb-1 text-xs">
                {t('profile.twoFactor.manualEntry')}
              </p>
              <div className="flex items-center justify-center gap-1">
                <code className="bg-muted break-all rounded px-2 py-1 font-mono text-xs">
                  {setup.data.secret}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('common.copy')}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(setup.data?.secret ?? '')
                      .then(() => toast.success(t('common.copied')))
                  }
                >
                  <CopyIcon />
                </Button>
              </div>
            </div>
          )}
        </div>
        <form id="tfa-enable" noValidate onSubmit={form.handleSubmit((v) => enable.mutate(v))}>
          <Field
            label={t('auth.twoFactor.code')}
            htmlFor="tfa-code"
            error={form.formState.errors.code?.message}
            required
          >
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className="text-center font-mono text-lg tracking-[0.4em]"
              {...form.register('code')}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="tfa-enable" disabled={!setup.data} loading={enable.isPending}>
            {t('profile.twoFactor.verify')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DisableDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { reloadSession } = useAuth();
  const form = useForm<{ password: string; code: string }>({
    resolver: zodResolver(twoFactorDisableSchema),
    defaultValues: { password: '', code: '' },
  });
  const disable = useMutation({
    mutationFn: (v: { password: string; code: string }) =>
      api('/auth/2fa/disable', { method: 'POST', body: v }),
    onSuccess: async () => {
      await reloadSession();
      toast.success(t('profile.twoFactor.disabled'));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('profile.twoFactor.disableTitle')}</DialogTitle>
          <DialogDescription>{t('profile.twoFactor.disableDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="tfa-disable"
          className="grid gap-4"
          noValidate
          onSubmit={form.handleSubmit((v) => disable.mutate(v))}
        >
          <Field
            label={t('profile.password.current')}
            htmlFor="tfd-pw"
            error={form.formState.errors.password?.message}
            required
          >
            <Input type="password" autoComplete="current-password" {...form.register('password')} />
          </Field>
          <Field
            label={t('auth.twoFactor.code')}
            htmlFor="tfd-code"
            error={form.formState.errors.code?.message}
            required
          >
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className="font-mono"
              {...form.register('code')}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="destructive"
            form="tfa-disable"
            loading={disable.isPending}
          >
            {t('profile.twoFactor.disable')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
