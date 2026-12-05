import { zodResolver } from '@hookform/resolvers/zod';
import { tenantProfileUpdateSchema } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImageUpIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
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
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys } from '@/features/admin-queries';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { TenantDto } from '@/lib/types';

type FormValues = z.input<typeof tenantProfileUpdateSchema>;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export function WorkspaceProfileForm({ tenant }: { tenant: TenantDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can, reloadSession } = useAuth();
  const editable = can('settings.edit');
  const p = tenant.profile;
  const defaults = React.useMemo<FormValues>(
    () => ({
      name: p.name,
      legalName: p.legalName ?? '',
      tin: p.tin ?? '',
      vrn: p.vrn ?? '',
      email: p.email,
      phone: p.phone,
      address: p.address ?? '',
      city: p.city ?? '',
      country: p.country,
      website: p.website ?? '',
      brandColor: p.brandColor,
    }),
    [p],
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(tenantProfileUpdateSchema),
    defaultValues: defaults,
  });
  React.useEffect(() => form.reset(defaults), [defaults, form]);
  const { errors, isDirty } = form.formState;

  const afterChange = () => {
    void qc.invalidateQueries({ queryKey: ['tenant'] });
    void reloadSession();
  };
  const save = useMutation({
    mutationFn: (values: FormValues) =>
      api<TenantDto>('/tenant/profile', { method: 'PATCH', body: values }),
    onSuccess: (res) => {
      qc.setQueryData(adminKeys.tenant, res);
      afterChange();
      toast.success(t('settings.saved'));
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <div className="grid max-w-3xl gap-5">
      <LogoCard logoUrl={p.logoUrl} name={p.name} editable={editable} onChanged={afterChange} />
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.profile.title')}</CardTitle>
          <CardDescription>{t('settings.profile.description')}</CardDescription>
        </CardHeader>
        <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          <CardContent>
            <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('settings.profile.name')}
                htmlFor="t-name"
                error={errors.name?.message}
                required
              >
                <Input {...form.register('name')} />
              </Field>
              <Field
                label={t('settings.profile.legalName')}
                htmlFor="t-legal"
                error={errors.legalName?.message}
              >
                <Input {...form.register('legalName')} />
              </Field>
              <Field
                label={t('settings.profile.tin')}
                htmlFor="t-tin"
                error={errors.tin?.message}
                hint={t('settings.profile.tinHint')}
              >
                <Input {...form.register('tin')} />
              </Field>
              <Field label={t('settings.profile.vrn')} htmlFor="t-vrn" error={errors.vrn?.message}>
                <Input {...form.register('vrn')} />
              </Field>
              <Field
                label={t('settings.profile.email')}
                htmlFor="t-email"
                error={errors.email?.message}
              >
                <Input
                  type="email"
                  {...form.register('email', { setValueAs: (v: string | null) => v || null })}
                />
              </Field>
              <Field
                label={t('settings.profile.phone')}
                htmlFor="t-phone"
                error={errors.phone?.message}
              >
                <Input
                  type="tel"
                  {...form.register('phone', { setValueAs: (v: string | null) => v || null })}
                />
              </Field>
              <Field
                label={t('settings.profile.address')}
                htmlFor="t-address"
                error={errors.address?.message}
                className="sm:col-span-2"
              >
                <Input {...form.register('address')} />
              </Field>
              <Field
                label={t('settings.profile.city')}
                htmlFor="t-city"
                error={errors.city?.message}
              >
                <Input {...form.register('city')} />
              </Field>
              <Field
                label={t('settings.profile.country')}
                htmlFor="t-country"
                error={errors.country?.message}
                hint={t('settings.profile.countryHint')}
              >
                <Input maxLength={2} className="uppercase" {...form.register('country')} />
              </Field>
              <Field
                label={t('settings.profile.website')}
                htmlFor="t-web"
                error={errors.website?.message}
              >
                <Input type="url" placeholder="https://" {...form.register('website')} />
              </Field>
              <Field
                label={t('settings.profile.brandColor')}
                htmlFor="t-color"
                error={errors.brandColor?.message}
                hint={t('settings.profile.brandColorHint')}
              >
                <Input
                  placeholder="#0D9488"
                  {...form.register('brandColor', { setValueAs: (v: string | null) => v || null })}
                />
              </Field>
            </fieldset>
          </CardContent>
          {editable && (
            <CardFooter className="justify-end gap-2 border-t pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={!isDirty}
                onClick={() => form.reset(defaults)}
              >
                {t('common.discard')}
              </Button>
              <Button type="submit" disabled={!isDirty} loading={save.isPending}>
                {t('common.saveChanges')}
              </Button>
            </CardFooter>
          )}
        </form>
      </Card>
    </div>
  );
}

function LogoCard({
  logoUrl,
  name,
  editable,
  onChanged,
}: {
  logoUrl: string | null;
  name: string;
  editable: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const input = React.useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append('file', file);
      return api('/tenant/logo', { method: 'POST', body });
    },
    onSuccess: () => {
      toast.success(t('settings.logo.updated'));
      onChanged();
    },
    onError: (err) => showApiError(err),
  });
  const remove = useMutation({
    mutationFn: () => api('/tenant/logo', { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('settings.logo.removed'));
      onChanged();
    },
    onError: (err) => showApiError(err),
  });

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(t('settings.logo.tooLarge'));
      return;
    }
    upload.mutate(file);
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-center">
        <div className="bg-muted flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={t('settings.logo.alt', { name })}
              className="size-full object-contain"
            />
          ) : (
            <ImageUpIcon className="text-muted-foreground size-7" />
          )}
        </div>
        <div className="flex-1">
          <p className="font-medium">{t('settings.logo.title')}</p>
          <p className="text-muted-foreground text-sm">{t('settings.logo.hint')}</p>
        </div>
        {editable && (
          <div className="flex gap-2">
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button
              variant="outline"
              loading={upload.isPending}
              onClick={() => input.current?.click()}
            >
              <ImageUpIcon /> {logoUrl ? t('settings.logo.replace') : t('settings.logo.upload')}
            </Button>
            {logoUrl && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('settings.logo.remove')}
                loading={remove.isPending}
                onClick={() => remove.mutate()}
              >
                <Trash2Icon />
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
