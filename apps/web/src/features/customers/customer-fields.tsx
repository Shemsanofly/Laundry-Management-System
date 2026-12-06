import { CUSTOMER_TYPES, SUPPORTED_CURRENCIES } from '@linenflow/shared';
import { Controller, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Field } from '@/components/common/form-field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { emptyToNull, type CustomerFormValues } from './form-utils';

/** The customer fields shared by the create dialog and the details tab. */
export function CustomerFields({
  form,
  idPrefix,
  disabled,
}: {
  form: UseFormReturn<CustomerFormValues>;
  idPrefix: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { errors } = form.formState;
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
      <Field
        label={t('customers.fields.name')}
        htmlFor={id('name')}
        error={errors.name?.message}
        required
      >
        <Input autoComplete="organization" {...form.register('name')} />
      </Field>
      <Field
        label={t('customers.fields.code')}
        htmlFor={id('code')}
        error={errors.code?.message}
        hint={t('customers.codeHint')}
        required
      >
        <Input className="uppercase" autoComplete="off" {...form.register('code')} />
      </Field>
      <Field label={t('customers.fields.type')} htmlFor={id('type')} error={errors.type?.message}>
        {(control) => (
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={disabled}>
                <SelectTrigger {...control}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOMER_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`customerType.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        )}
      </Field>
      <Field label={t('customers.fields.city')} htmlFor={id('city')} error={errors.city?.message}>
        <Input {...form.register('city')} />
      </Field>
      <Field
        label={t('customers.fields.email')}
        htmlFor={id('email')}
        error={errors.email?.message}
      >
        <Input type="email" {...form.register('email', { setValueAs: emptyToNull })} />
      </Field>
      <Field
        label={t('customers.fields.phone')}
        htmlFor={id('phone')}
        error={errors.phone?.message}
      >
        <Input
          type="tel"
          placeholder="+255 7XX XXX XXX"
          {...form.register('phone', { setValueAs: emptyToNull })}
        />
      </Field>
      <Field
        label={t('customers.fields.billingAddress')}
        htmlFor={id('billing')}
        error={errors.billingAddress?.message}
        className="sm:col-span-2"
      >
        <Input {...form.register('billingAddress')} />
      </Field>
      <Field label={t('customers.fields.tin')} htmlFor={id('tin')} error={errors.tin?.message}>
        <Input inputMode="numeric" {...form.register('tin')} />
      </Field>
      <Field label={t('customers.fields.vrn')} htmlFor={id('vrn')} error={errors.vrn?.message}>
        <Input {...form.register('vrn')} />
      </Field>
      <Field
        label={t('customers.fields.currency')}
        htmlFor={id('currency')}
        error={errors.currency?.message}
        hint={t('customers.currencyHint')}
      >
        {(control) => (
          <Controller
            control={form.control}
            name="currency"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={disabled}>
                <SelectTrigger {...control}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        )}
      </Field>
      <Field
        label={t('customers.fields.paymentTerms')}
        htmlFor={id('terms')}
        error={errors.paymentTermsDays?.message}
        hint={t('customers.paymentTermsHint')}
      >
        <Input
          type="number"
          min={0}
          max={365}
          inputMode="numeric"
          {...form.register('paymentTermsDays', { valueAsNumber: true })}
        />
      </Field>
      <Field
        label={t('customers.fields.creditLimit')}
        htmlFor={id('credit')}
        error={errors.creditLimit?.message}
        hint={t('customers.creditLimitHint')}
      >
        <Input inputMode="decimal" {...form.register('creditLimit', { setValueAs: emptyToNull })} />
      </Field>
      <Field
        label={t('customers.fields.notes')}
        htmlFor={id('notes')}
        error={errors.notes?.message}
        className="sm:col-span-2"
      >
        <Textarea rows={3} {...form.register('notes')} />
      </Field>
    </fieldset>
  );
}
