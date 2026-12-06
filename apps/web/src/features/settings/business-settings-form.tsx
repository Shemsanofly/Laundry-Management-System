import { zodResolver } from '@hookform/resolvers/zod';
import { DATE_FORMATS, SUPPORTED_CURRENCIES, tenantSettingsUpdateSchema } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys } from '@/features/admin-queries';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { showApiError } from '@/lib/form-errors';
import type { TenantDto } from '@/lib/types';

type FormValues = z.input<typeof tenantSettingsUpdateSchema>;

const PREFERRED_ZONES = [
  'Africa/Dar_es_Salaam',
  'Africa/Nairobi',
  'Africa/Kampala',
  'Africa/Kigali',
  'Africa/Johannesburg',
  'Asia/Dubai',
  'Europe/London',
  'UTC',
];

function timezones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (k: string) => string[] };
  const all = intl.supportedValuesOf?.('timeZone') ?? [];
  return [...PREFERRED_ZONES, ...all.filter((z) => !PREFERRED_ZONES.includes(z))];
}

export function BusinessSettingsForm({ tenant }: { tenant: TenantDto }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { can, reloadSession } = useAuth();
  const editable = can('settings.edit');
  const s = tenant.settings;
  const defaults = React.useMemo<FormValues>(
    () => ({ ...s, vatRatePercent: Number(s.vatRatePercent) }),
    [s],
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(tenantSettingsUpdateSchema),
    defaultValues: defaults,
  });
  React.useEffect(() => form.reset(defaults), [defaults, form]);
  const { errors, isDirty } = form.formState;
  const [vatEnabled, dateFormat, timezone] = useWatch({
    control: form.control,
    name: ['vatEnabled', 'dateFormat', 'timezone'],
  });
  const zones = React.useMemo(timezones, []);

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      api<TenantDto>('/tenant/settings', { method: 'PATCH', body: values }),
    onSuccess: (res) => {
      qc.setQueryData(adminKeys.tenant, res);
      void reloadSession();
      toast.success(t('settings.saved'));
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <form
      className="grid max-w-3xl gap-5"
      noValidate
      onSubmit={form.handleSubmit((v) => save.mutate(v))}
    >
      <fieldset disabled={!editable} className="grid gap-5">
        <Card>
          <CardHeader>
            <CardTitle>{t('settings.business.regional')}</CardTitle>
            <CardDescription>{t('settings.business.regionalDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('settings.business.currency')}
              htmlFor="s-currency"
              error={errors.defaultCurrency?.message}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="defaultCurrency"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={!editable}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`settings.business.currencies.${c}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('settings.business.timezone')}
              htmlFor="s-tz"
              error={errors.timezone?.message}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="timezone"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={!editable}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        {zones.map((z) => (
                          <SelectItem key={z} value={z}>
                            {z.replace(/_/g, ' ')}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('settings.business.locale')}
              htmlFor="s-locale"
              error={errors.locale?.message}
              hint={t('settings.business.localeHint')}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="locale"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={!editable}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="en">English</SelectItem>
                        <SelectItem value="sw">Kiswahili</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('settings.business.dateFormat')}
              htmlFor="s-date"
              error={errors.dateFormat?.message}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="dateFormat"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={!editable}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DATE_FORMATS.map((d) => (
                          <SelectItem key={d} value={d}>
                            {formatDate(new Date(), {
                              dateFormat: d,
                              timezone: timezone ?? s.timezone,
                              locale: i18n.language,
                            })}{' '}
                            <span className="text-muted-foreground">({d})</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <p className="text-muted-foreground text-xs sm:col-span-2">
              {t('settings.business.preview', {
                date: formatDate(new Date(), {
                  dateFormat: dateFormat ?? s.dateFormat,
                  timezone: timezone ?? s.timezone,
                  locale: i18n.language,
                }),
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('settings.business.tax')}</CardTitle>
            <CardDescription>{t('settings.business.taxDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Controller
              control={form.control}
              name="vatEnabled"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-4 rounded-md border p-3 sm:col-span-2">
                  <span>
                    <span className="block text-sm font-medium">
                      {t('settings.business.vatEnabled')}
                    </span>
                    <span className="text-muted-foreground block text-xs">
                      {t('settings.business.vatHint')}
                    </span>
                  </span>
                  <Switch
                    checked={Boolean(field.value)}
                    onCheckedChange={field.onChange}
                    disabled={!editable}
                  />
                </label>
              )}
            />
            <Field
              label={t('settings.business.vatRate')}
              htmlFor="s-vat"
              error={errors.vatRatePercent?.message}
            >
              <Input
                type="number"
                step="0.01"
                min={0}
                max={100}
                disabled={!vatEnabled}
                {...form.register('vatRatePercent')}
              />
            </Field>
            <div />
            <Field
              label={t('settings.business.invoicePrefix')}
              htmlFor="s-inv"
              error={errors.invoicePrefix?.message}
              hint={t('settings.business.prefixHint')}
            >
              <Input className="uppercase" maxLength={6} {...form.register('invoicePrefix')} />
            </Field>
            <Field
              label={t('settings.business.orderPrefix')}
              htmlFor="s-ord"
              error={errors.orderPrefix?.message}
              hint={t('settings.business.prefixHint')}
            >
              <Input className="uppercase" maxLength={6} {...form.register('orderPrefix')} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('settings.business.costing')}</CardTitle>
            <CardDescription>{t('settings.business.costingDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('settings.business.electricityTariff')}
              htmlFor="s-kwh"
              error={errors.electricityTariffPerKwh?.message}
              hint={t('settings.business.tariffHint')}
            >
              <Input
                inputMode="decimal"
                placeholder="—"
                {...form.register('electricityTariffPerKwh', {
                  setValueAs: (v: string | null) => (v == null || v.trim() === '' ? null : v),
                })}
              />
            </Field>
            <Field
              label={t('settings.business.waterTariff')}
              htmlFor="s-m3"
              error={errors.waterTariffPerM3?.message}
              hint={t('settings.business.tariffHint')}
            >
              <Input
                inputMode="decimal"
                placeholder="—"
                {...form.register('waterTariffPerM3', {
                  setValueAs: (v: string | null) => (v == null || v.trim() === '' ? null : v),
                })}
              />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('settings.business.security')}</CardTitle>
            <CardDescription>{t('settings.business.securityDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Field
              label={t('settings.business.sessionTimeout')}
              htmlFor="s-timeout"
              error={errors.sessionTimeoutMinutes?.message}
              hint={t('settings.business.sessionTimeoutHint')}
              className="max-w-xs"
            >
              <Input
                type="number"
                min={15}
                max={1440}
                step={5}
                {...form.register('sessionTimeoutMinutes')}
              />
            </Field>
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
        </Card>
      </fieldset>
    </form>
  );
}
