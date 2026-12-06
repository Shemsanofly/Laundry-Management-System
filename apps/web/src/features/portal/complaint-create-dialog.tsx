import { zodResolver } from '@hookform/resolvers/zod';
import {
  COMPLAINT_CATEGORIES,
  portalComplaintCreateSchema,
  type PortalComplaintCreateInput,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { invalidatePortal, portalKeys } from './queries';
import type { ComplaintDetailDto, PortalOrderSummaryDto } from './types';

type Values = PortalComplaintCreateInput;
const NONE = '__none';

/** The customer reports a problem, optionally about one of its orders. */
export function ComplaintCreateDialog({
  open,
  onClose,
  orderId,
}: {
  open: boolean;
  onClose: () => void;
  /** Pre-selects an order (from the order page). */
  orderId?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const orders = useQuery({
    queryKey: [...portalKeys.orders, { view: 'all', pick: true }],
    queryFn: () =>
      api<Paginated<PortalOrderSummaryDto>>('/portal/orders', {
        query: { view: 'all', pageSize: 50 },
      }),
    enabled: open,
  });
  const form = useForm<Values>({
    resolver: zodResolver(portalComplaintCreateSchema),
    defaultValues: { category: 'QUALITY', subject: '', description: '', orderId: null },
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (open)
      form.reset({
        category: orderId ? 'MISSING_ITEMS' : 'QUALITY',
        subject: '',
        description: '',
        orderId: orderId ?? null,
      });
  }, [open, orderId, form]);

  const create = useMutation({
    mutationFn: (body: Values) =>
      api<ComplaintDetailDto>('/portal/complaints', { method: 'POST', body }),
    onSuccess: (c) => {
      invalidatePortal(qc);
      toast.success(t('portal.complaints.created', { number: c.complaintNumber }));
      onClose();
      void navigate(`/portal/complaints/${c.id}`);
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('portal.complaints.newTitle')}</DialogTitle>
          <DialogDescription>{t('portal.complaints.newDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="portal-complaint"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('complaints.fields.category')} htmlFor="cmp-category" required>
              {(control) => (
                <Controller
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {COMPLAINT_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`complaintCategory.${c}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('complaints.fields.order')}
              htmlFor="cmp-order"
              error={errors.orderId?.message}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="orderId"
                  render={({ field }) => (
                    <Select
                      value={field.value ?? NONE}
                      onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>{t('complaints.noOrder')}</SelectItem>
                        {orders.data?.data.map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {o.orderNumber}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
          </div>
          <Field
            label={t('complaints.fields.subject')}
            htmlFor="cmp-subject"
            error={errors.subject?.message}
            required
          >
            <Input maxLength={160} {...form.register('subject')} />
          </Field>
          <Field
            label={t('complaints.fields.description')}
            htmlFor="cmp-description"
            error={errors.description?.message}
            hint={t('portal.complaints.descriptionHint')}
            required
          >
            <Textarea rows={5} {...form.register('description')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="portal-complaint" loading={create.isPending}>
            {t('portal.complaints.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
