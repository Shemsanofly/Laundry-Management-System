import { zodResolver } from '@hookform/resolvers/zod';
import {
  locationInputSchema,
  type CustomerDto,
  type LocationDto,
  type LocationInput,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MapPinIcon, PencilIcon, PlusIcon, StarIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { EmptyState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ToggleRow } from './form-bits';
import { emptyToNull } from './form-utils';

const emptyLocation: LocationInput = {
  name: '',
  address: '',
  city: '',
  contactName: '',
  phone: null,
  deliveryNotes: '',
  isDefault: false,
  isActive: true,
};

function toForm(l: LocationDto): LocationInput {
  return {
    name: l.name,
    address: l.address,
    city: l.city ?? '',
    contactName: l.contactName ?? '',
    phone: l.phone,
    deliveryNotes: l.deliveryNotes ?? '',
    isDefault: l.isDefault,
    isActive: l.isActive,
  };
}

export function CustomerLocationsTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = can('customers.edit');
  const [editing, setEditing] = React.useState<LocationDto | 'new' | null>(null);

  const remove = (l: LocationDto) =>
    confirm({
      title: t('customers.locations.deleteTitle', { name: l.name }),
      description: t('customers.locations.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/customers/${customer.id}/locations/${l.id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: opsKeys.customer(customer.id) });
          toast.success(t('customers.locations.deleted', { name: l.name }));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('customers.locations.description')}</p>
        {editable && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <PlusIcon /> {t('customers.locations.add')}
          </Button>
        )}
      </div>
      {customer.locations.length === 0 ? (
        <Card>
          <EmptyState
            icon={MapPinIcon}
            title={t('customers.locations.empty')}
            description={t('customers.locations.emptyDescription')}
          />
        </Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {customer.locations.map((l) => (
            <li key={l.id}>
              <Card className="h-full gap-0 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {l.name}
                      {l.isDefault && (
                        <Badge variant="default">
                          <StarIcon className="size-3" /> {t('customers.locations.default')}
                        </Badge>
                      )}
                      {!l.isActive && <Badge variant="secondary">{t('customers.inactive')}</Badge>}
                    </p>
                    <p className="text-muted-foreground mt-1 text-sm">
                      {[l.address, l.city].filter(Boolean).join(', ')}
                    </p>
                    {(l.contactName || l.phone) && (
                      <p className="text-muted-foreground mt-1 text-xs">
                        {[l.contactName, l.phone].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {l.deliveryNotes && <p className="mt-2 text-xs">{l.deliveryNotes}</p>}
                  </div>
                  {editable && (
                    <div className="flex shrink-0 gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('customers.locations.editNamed', { name: l.name })}
                        onClick={() => setEditing(l)}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('customers.locations.deleteNamed', { name: l.name })}
                        onClick={() => remove(l)}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <LocationDialog
          customerId={customer.id}
          location={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {dialog}
    </>
  );
}

function LocationDialog({
  customerId,
  location,
  onClose,
}: {
  customerId: string;
  location: LocationDto | 'new' | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = location === 'new';
  const form = useForm<LocationInput>({
    resolver: zodResolver(locationInputSchema),
    defaultValues: emptyLocation,
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (location) form.reset(location === 'new' ? emptyLocation : toForm(location));
  }, [location, form]);

  const save = useMutation({
    mutationFn: (values: LocationInput) =>
      location && location !== 'new'
        ? api<LocationDto>(`/customers/${customerId}/locations/${location.id}`, {
            method: 'PATCH',
            body: values,
          })
        : api<LocationDto>(`/customers/${customerId}/locations`, { method: 'POST', body: values }),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: opsKeys.customer(customerId) });
      toast.success(t('customers.locations.saved', { name: saved.name }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={Boolean(location)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isNew ? t('customers.locations.add') : t('customers.locations.edit')}
          </DialogTitle>
          <DialogDescription>{t('customers.locations.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="location-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('customers.locations.fields.name')}
            htmlFor="loc-name"
            error={errors.name?.message}
            required
          >
            <Input {...form.register('name')} />
          </Field>
          <Field
            label={t('customers.locations.fields.city')}
            htmlFor="loc-city"
            error={errors.city?.message}
          >
            <Input {...form.register('city')} />
          </Field>
          <Field
            label={t('customers.locations.fields.address')}
            htmlFor="loc-address"
            error={errors.address?.message}
            className="sm:col-span-2"
            required
          >
            <Input {...form.register('address')} />
          </Field>
          <Field
            label={t('customers.locations.fields.contactName')}
            htmlFor="loc-contact"
            error={errors.contactName?.message}
          >
            <Input {...form.register('contactName')} />
          </Field>
          <Field
            label={t('customers.locations.fields.phone')}
            htmlFor="loc-phone"
            error={errors.phone?.message}
          >
            <Input type="tel" {...form.register('phone', { setValueAs: emptyToNull })} />
          </Field>
          <Field
            label={t('customers.locations.fields.deliveryNotes')}
            htmlFor="loc-notes"
            error={errors.deliveryNotes?.message}
            hint={t('customers.locations.deliveryNotesHint')}
            className="sm:col-span-2"
          >
            <Textarea rows={2} {...form.register('deliveryNotes')} />
          </Field>
          <ToggleRow
            control={form.control}
            name="isDefault"
            label={t('customers.locations.fields.isDefault')}
            hint={t('customers.locations.isDefaultHint')}
            className="sm:col-span-2"
          />
          {!isNew && (
            <ToggleRow
              control={form.control}
              name="isActive"
              label={t('customers.locations.fields.isActive')}
              className="sm:col-span-2"
            />
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="location-form" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
