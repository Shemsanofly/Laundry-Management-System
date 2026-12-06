import { zodResolver } from '@hookform/resolvers/zod';
import {
  invoiceCreateSchema,
  type InvoiceDetailDto,
  type OrderSummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { OrderStatusBadge } from '@/features/ops/badges';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { CustomerPicker, type CustomerRef } from './customer-picker';
import { fromMinor, minor } from './money';
import { localizeMessage } from '@/lib/messages';

type FormValues = z.input<typeof invoiceCreateSchema>;

/** Drafts an invoice from a customer's delivered orders that are not invoiced yet. */
export function InvoiceCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('invoices.create')}</DialogTitle>
          <DialogDescription>{t('invoices.createDescription')}</DialogDescription>
        </DialogHeader>
        {open && <InvoiceCreateForm onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function InvoiceCreateForm({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [customer, setCustomer] = React.useState<CustomerRef | null>(null);
  const form = useForm<FormValues>({
    resolver: zodResolver(invoiceCreateSchema),
    defaultValues: { customerId: '', orderIds: [], notes: '' },
  });
  const { errors } = form.formState;
  const selected = form.watch('orderIds');

  const orders = useQuery({
    queryKey: [...opsKeys.orders, 'uninvoiced', customer?.id],
    queryFn: () =>
      api<Paginated<OrderSummaryDto>>('/orders', {
        query: {
          customerId: customer?.id,
          uninvoiced: true,
          pageSize: 100,
          sort: 'createdAt',
          order: 'asc',
        },
      }).then((r) => r.data),
    enabled: Boolean(customer) && can('orders.view'),
  });
  const rows = orders.data ?? [];
  const selectedRows = rows.filter((o) => selected.includes(o.id));
  const selectedTotal = selectedRows.reduce((s, o) => s + minor(o.subtotal), 0);
  const branches = new Set(selectedRows.map((o) => o.branch.id));

  const toggle = (id: string, on: boolean) =>
    form.setValue('orderIds', on ? [...selected, id] : selected.filter((x) => x !== id), {
      shouldValidate: form.formState.isSubmitted,
    });

  const create = useMutation({
    mutationFn: (body: FormValues) => api<InvoiceDetailDto>('/invoices', { method: 'POST', body }),
    onSuccess: (inv) => {
      invalidateOperations(qc);
      toast.success(t('invoices.created'));
      onCancel();
      void navigate(`/invoices/${inv.id}`);
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <>
      <form
        id="invoice-create"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => create.mutate(v))}
      >
        <Field
          label={t('invoices.fields.customer')}
          htmlFor="inv-customer"
          error={errors.customerId?.message}
          required
        >
          {(control) => (
            <CustomerPicker
              id={control.id}
              invalid={control['aria-invalid']}
              describedBy={control['aria-describedby']}
              value={customer}
              onChange={(c) => {
                setCustomer(c);
                form.setValue('customerId', c?.id ?? '', { shouldValidate: true });
                form.setValue('orderIds', []);
              }}
            />
          )}
        </Field>

        {customer && (
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label>{t('invoices.ordersToBill')}</Label>
              {rows.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    form.setValue(
                      'orderIds',
                      selected.length === rows.length ? [] : rows.map((o) => o.id),
                    )
                  }
                >
                  {selected.length === rows.length
                    ? t('invoices.selectNone')
                    : t('invoices.selectAll')}
                </Button>
              )}
            </div>
            {!can('orders.view') ? (
              <p className="text-muted-foreground text-sm">{t('invoices.noOrderAccess')}</p>
            ) : orders.isPending ? (
              <p className="text-muted-foreground text-sm">{t('common.loading')}</p>
            ) : orders.isError ? (
              <p className="text-destructive text-sm">{t('errors.loadFailed')}</p>
            ) : rows.length === 0 ? (
              <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-6 text-center text-sm">
                {t('invoices.nothingToBill')}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {rows.map((o) => {
                  const checked = selected.includes(o.id);
                  return (
                    <li key={o.id}>
                      <label className="hover:bg-muted/50 flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) => toggle(o.id, Boolean(v))}
                          aria-label={o.orderNumber}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{o.orderNumber}</span>
                            <OrderStatusBadge status={o.status} />
                          </div>
                          <div className="text-muted-foreground text-xs">
                            {o.branch.code} · {t('invoices.pieces', { count: o.pieces })} ·{' '}
                            {f.date(o.createdAt)}
                          </div>
                        </div>
                        <span className="tabular">{f.money(o.subtotal, o.currency)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {errors.orderIds?.message && (
              <p className="text-destructive text-xs">{localizeMessage(errors.orderIds.message)}</p>
            )}
            {branches.size > 1 && (
              <p className="text-destructive text-xs" role="alert">
                {t('invoices.oneBranch')}
              </p>
            )}
            {selectedRows.length > 0 && (
              <p className="text-muted-foreground text-sm">
                {t('invoices.selectedSummary', {
                  count: selectedRows.length,
                  amount: f.money(fromMinor(selectedTotal), customer.currency),
                })}
              </p>
            )}
          </div>
        )}

        <Field
          label={t('invoices.fields.notes')}
          htmlFor="inv-notes"
          error={errors.notes?.message}
          hint={t('invoices.notesHint')}
        >
          <Textarea rows={2} {...form.register('notes')} />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={create.isPending}>
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          form="invoice-create"
          loading={create.isPending}
          disabled={!customer || selected.length === 0}
        >
          {t('invoices.createDraft')}
        </Button>
      </DialogFooter>
    </>
  );
}
