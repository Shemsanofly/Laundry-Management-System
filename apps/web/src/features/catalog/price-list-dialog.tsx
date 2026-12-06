import { zodResolver } from '@hookform/resolvers/zod';
import {
  SUPPORTED_CURRENCIES,
  priceListInputSchema,
  priceListUpdateSchema,
  type PriceListDetailDto,
  type PriceListDto,
  type PriceListInput,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { CustomerCombobox, type CustomerOption } from '@/features/customers/customer-combobox';
import { ToggleRow } from '@/features/customers/form-bits';
import { emptyToNull } from '@/features/customers/form-utils';
import { opsKeys } from '@/features/ops/queries';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { localizeMessage } from '@/lib/messages';

const emptyList: PriceListInput = {
  name: '',
  currency: 'TZS',
  customerId: null,
  isDefault: false,
  isActive: true,
  validFrom: null,
  validTo: null,
  notes: '',
};

/**
 * Creates a price list (`priceList === 'new'`) or edits one. Currency and customer are fixed once
 * a list exists, because its prices are expressed in that currency for that customer.
 */
export function PriceListDialog({
  priceList,
  onClose,
}: {
  priceList: PriceListDto | 'new' | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isNew = priceList === 'new';
  const [customer, setCustomer] = React.useState<CustomerOption | null>(null);
  // Validate with the create schema or the (narrower) update schema, whichever applies now.
  const isNewRef = React.useRef(isNew);
  isNewRef.current = isNew;
  const form = useForm<PriceListInput>({
    resolver: (values, ctx, opts) =>
      zodResolver((isNewRef.current ? priceListInputSchema : priceListUpdateSchema) as never)(
        values,
        ctx,
        opts as never,
      ) as never,
    defaultValues: emptyList,
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (!priceList) return;
    if (priceList === 'new') {
      form.reset(emptyList);
      setCustomer(null);
    } else {
      form.reset({
        name: priceList.name,
        currency: priceList.currency as PriceListInput['currency'],
        customerId: priceList.customer?.id ?? null,
        isDefault: priceList.isDefault,
        isActive: priceList.isActive,
        validFrom: priceList.validFrom,
        validTo: priceList.validTo,
        notes: priceList.notes ?? '',
      });
      setCustomer(priceList.customer);
    }
  }, [priceList, form]);

  const save = useMutation({
    mutationFn: (values: PriceListInput) =>
      priceList && priceList !== 'new'
        ? api<PriceListDetailDto>(`/price-lists/${priceList.id}`, { method: 'PATCH', body: values })
        : api<PriceListDetailDto>('/price-lists', { method: 'POST', body: values }),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: opsKeys.priceLists });
      toast.success(t('catalog.priceLists.saved', { name: saved.name }));
      onClose();
      if (isNew) void navigate(`/catalog/price-lists/${saved.id}`);
    },
    onError: (err) => showApiError(err, form),
  });

  const customerId = form.watch('customerId');

  return (
    <Dialog open={Boolean(priceList)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isNew ? t('catalog.priceLists.add') : t('catalog.priceLists.edit')}
          </DialogTitle>
          <DialogDescription>
            {isNew
              ? t('catalog.priceLists.addDescription')
              : t('catalog.priceLists.editDescription')}
          </DialogDescription>
        </DialogHeader>
        <form
          id="price-list-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('catalog.priceLists.fields.name')}
            htmlFor="pl-name"
            error={errors.name?.message}
            className="sm:col-span-2"
            required
          >
            <Input {...form.register('name')} />
          </Field>
          <Field
            label={t('catalog.priceLists.fields.currency')}
            htmlFor="pl-currency"
            error={errors.currency?.message}
            hint={isNew ? undefined : t('catalog.priceLists.fixedHint')}
          >
            {(control) => (
              <Controller
                control={form.control}
                name="currency"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange} disabled={!isNew}>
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
            label={t('catalog.priceLists.fields.customer')}
            htmlFor="pl-customer"
            error={errors.customerId?.message}
            hint={isNew ? t('catalog.priceLists.customerHint') : t('catalog.priceLists.fixedHint')}
          >
            {(control) => (
              <CustomerCombobox
                value={customer}
                control={control}
                disabled={!isNew}
                clearable
                placeholder={t('catalog.priceLists.allCustomers')}
                onChange={(c) => {
                  setCustomer(c);
                  form.setValue('customerId', c?.id ?? null, { shouldDirty: true });
                  if (c) form.setValue('isDefault', false);
                }}
              />
            )}
          </Field>
          <Field
            label={t('catalog.priceLists.fields.validFrom')}
            htmlFor="pl-from"
            error={errors.validFrom?.message}
          >
            <Input type="date" {...form.register('validFrom', { setValueAs: emptyToNull })} />
          </Field>
          <Field
            label={t('catalog.priceLists.fields.validTo')}
            htmlFor="pl-to"
            error={errors.validTo?.message}
          >
            <Input type="date" {...form.register('validTo', { setValueAs: emptyToNull })} />
          </Field>
          <ToggleRow
            control={form.control}
            name="isDefault"
            label={t('catalog.priceLists.fields.isDefault')}
            hint={t('catalog.priceLists.isDefaultHint')}
            disabled={Boolean(customerId)}
            className="sm:col-span-2"
          />
          {errors.isDefault?.message && (
            <p className="text-destructive -mt-2 text-xs sm:col-span-2">
              {localizeMessage(errors.isDefault.message)}
            </p>
          )}
          <ToggleRow
            control={form.control}
            name="isActive"
            label={t('catalog.priceLists.fields.isActive')}
            hint={t('catalog.priceLists.isActiveHint')}
            className="sm:col-span-2"
          />
          <Field
            label={t('catalog.priceLists.fields.notes')}
            htmlFor="pl-notes"
            error={errors.notes?.message}
            className="sm:col-span-2"
          >
            <Textarea rows={2} {...form.register('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="price-list-form" loading={save.isPending}>
            {isNew ? t('catalog.priceLists.create') : t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
