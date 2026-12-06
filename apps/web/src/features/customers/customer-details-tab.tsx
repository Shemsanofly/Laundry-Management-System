import { zodResolver } from '@hookform/resolvers/zod';
import { customerInputSchema, type CustomerDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PowerIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { CustomerFields } from './customer-fields';
import { customerToForm, type CustomerFormValues } from './form-utils';

export function CustomerDetailsTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = can('customers.edit');
  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerInputSchema),
    defaultValues: customerToForm(customer),
  });

  React.useEffect(() => {
    form.reset(customerToForm(customer));
  }, [customer, form]);

  const save = useMutation({
    mutationFn: (values: Partial<CustomerFormValues>) =>
      api<CustomerDto>(`/customers/${customer.id}`, { method: 'PATCH', body: values }),
    onSuccess: (updated) => {
      qc.setQueryData(opsKeys.customer(customer.id), updated);
      void qc.invalidateQueries({ queryKey: opsKeys.customers });
      toast.success(t('customers.saved', { name: updated.name }));
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CUSTOMER_CODE_TAKEN')
        form.setError('code', { message: err.message });
      else showApiError(err, form);
    },
  });

  const toggleActive = () =>
    confirm({
      title: customer.isActive
        ? t('customers.deactivateTitle', { name: customer.name })
        : t('customers.activateTitle', { name: customer.name }),
      description: customer.isActive ? t('customers.deactivateDescription') : undefined,
      destructive: customer.isActive,
      confirmLabel: customer.isActive ? t('customers.deactivate') : t('customers.activate'),
      // A failure is reported by the mutation and keeps the dialog open.
      onConfirm: () => save.mutateAsync({ isActive: !customer.isActive }),
    });

  const remove = () =>
    confirm({
      title: t('customers.deleteTitle', { name: customer.name }),
      description: t('customers.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/customers/${customer.id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: opsKeys.customers });
          toast.success(t('customers.deleted', { name: customer.name }));
          void navigate('/customers', { replace: true });
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('customers.detailsTitle')}</CardTitle>
          <CardDescription>{t('customers.detailsDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            noValidate
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
            className="grid gap-4"
          >
            <CustomerFields form={form} idPrefix="cd" disabled={!editable} />
            {editable && (
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!form.formState.isDirty}
                  onClick={() => form.reset(customerToForm(customer))}
                >
                  {t('common.discard')}
                </Button>
                <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
                  {t('common.saveChanges')}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {(editable || can('customers.delete')) && (
        <Card>
          <CardHeader>
            <CardTitle>{t('customers.manageTitle')}</CardTitle>
            <CardDescription>{t('customers.manageDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {editable && (
              <Button variant="outline" onClick={toggleActive}>
                <PowerIcon />
                {customer.isActive ? t('customers.deactivate') : t('customers.activate')}
              </Button>
            )}
            {can('customers.delete') && (
              <Button variant="outline" className="text-destructive" onClick={remove}>
                <Trash2Icon /> {t('customers.delete')}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
      {dialog}
    </div>
  );
}
