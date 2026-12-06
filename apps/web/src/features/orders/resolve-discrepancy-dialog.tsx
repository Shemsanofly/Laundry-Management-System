import { zodResolver } from '@hookform/resolvers/zod';
import { discrepancyResolveSchema, type DiscrepancyDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

type Values = z.input<typeof discrepancyResolveSchema>;

/** Closes a discrepancy as resolved (linen found, customer agreed) or written off. */
export function ResolveDiscrepancyDialog({
  discrepancy,
  onClose,
}: {
  discrepancy: DiscrepancyDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<Values>({
    resolver: zodResolver(discrepancyResolveSchema),
    defaultValues: { status: 'RESOLVED', resolution: '' },
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (discrepancy) form.reset({ status: 'RESOLVED', resolution: '' });
  }, [discrepancy, form]);

  const resolve = useMutation({
    mutationFn: (body: Values) =>
      api<DiscrepancyDto>(`/discrepancies/${discrepancy!.id}/resolve`, { method: 'POST', body }),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: opsKeys.order(d.order.id) });
      invalidateOperations(qc);
      toast.success(t('discrepancies.resolved'));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={Boolean(discrepancy)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('discrepancies.resolveTitle')}</DialogTitle>
          <DialogDescription>
            {discrepancy &&
              t('discrepancies.resolveDescription', {
                count: discrepancy.quantity,
                type: t(`discrepancyType.${discrepancy.type}`),
                order: discrepancy.order.orderNumber,
              })}
          </DialogDescription>
        </DialogHeader>
        <form
          id="resolve-discrepancy"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => resolve.mutate(v))}
        >
          <Field label={t('discrepancies.fields.outcome')} htmlFor="res-status" required>
            {(control) => (
              <Controller
                control={form.control}
                name="status"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="RESOLVED">{t('discrepancyStatus.RESOLVED')}</SelectItem>
                      <SelectItem value="WRITTEN_OFF">
                        {t('discrepancyStatus.WRITTEN_OFF')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field
            label={t('discrepancies.fields.resolution')}
            htmlFor="res-text"
            error={errors.resolution?.message}
            hint={t('discrepancies.resolutionHint')}
            required
          >
            <Textarea rows={3} {...form.register('resolution')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="resolve-discrepancy" loading={resolve.isPending}>
            {t('discrepancies.resolve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
