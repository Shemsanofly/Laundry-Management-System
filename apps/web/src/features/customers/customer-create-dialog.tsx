import { zodResolver } from '@hookform/resolvers/zod';
import { customerInputSchema, type CustomerDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { opsKeys } from '@/features/ops/queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { CustomerFields } from './customer-fields';
import { emptyCustomer, type CustomerFormValues } from './form-utils';

export function CustomerCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerInputSchema),
    defaultValues: emptyCustomer,
  });

  const create = useMutation({
    mutationFn: (values: CustomerFormValues) =>
      api<CustomerDto>('/customers', { method: 'POST', body: values }),
    onSuccess: (customer) => {
      void qc.invalidateQueries({ queryKey: opsKeys.customers });
      toast.success(t('customers.created', { name: customer.name }));
      onOpenChange(false);
      form.reset(emptyCustomer);
      void navigate(`/customers/${customer.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CUSTOMER_CODE_TAKEN')
        form.setError('code', { message: err.message });
      else showApiError(err, form);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('customers.add')}</DialogTitle>
          <DialogDescription>{t('customers.addDescription')}</DialogDescription>
        </DialogHeader>
        <form id="customer-create" noValidate onSubmit={form.handleSubmit((v) => create.mutate(v))}>
          <CustomerFields form={form} idPrefix="cc" />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="customer-create" loading={create.isPending}>
            {t('customers.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
