import { zodResolver } from '@hookform/resolvers/zod';
import {
  COLLECTION_WINDOWS,
  collectionRequestCreateSchema,
  type CollectionRequestCreateInput,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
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
import { useAuth } from '@/features/auth/auth-context';
import { ToggleRow } from '@/features/customers/form-bits';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { invalidatePortal, portalKeys, today } from './queries';
import type { CollectionRequestDto, PortalAccountDto } from './types';

type Values = CollectionRequestCreateInput;

/** The customer asks the laundry to collect linen on a date, with an estimate per category. */
export function RequestCreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { session } = useAuth();
  const tz = session?.tenant.settings.timezone ?? 'Africa/Dar_es_Salaam';
  const account = useQuery({
    queryKey: portalKeys.account,
    queryFn: () => api<PortalAccountDto>('/portal/account'),
    enabled: open,
  });
  const locations = account.data?.locations ?? [];
  const categories = account.data?.linenCategories ?? [];
  const data = account.data;
  const defaults = React.useCallback((): Values => {
    const locs = data?.locations ?? [];
    return {
      requestedDate: today(tz),
      timeWindow: 'ANY',
      isExpress: false,
      notes: '',
      locationId: locs.find((l) => l.isDefault)?.id ?? locs[0]?.id ?? null,
      lines: [],
    };
  }, [tz, data]);
  const form = useForm<Values>({
    resolver: zodResolver(collectionRequestCreateSchema),
    defaultValues: defaults(),
  });
  const { errors } = form.formState;
  const lines = useFieldArray({ control: form.control, name: 'lines', keyName: 'key' });

  React.useEffect(() => {
    if (open) form.reset(defaults());
  }, [open, form, defaults]);

  const create = useMutation({
    mutationFn: (body: Values) =>
      api<CollectionRequestDto>('/portal/collection-requests', { method: 'POST', body }),
    onSuccess: (r) => {
      invalidatePortal(qc);
      toast.success(t('portal.requests.created', { number: r.requestNumber }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('portal.requests.newTitle')}</DialogTitle>
          <DialogDescription>{t('portal.requests.newDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="portal-request"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('portal.requests.fields.date')}
              htmlFor="req-date"
              error={errors.requestedDate?.message}
              required
            >
              <Input type="date" min={today(tz)} {...form.register('requestedDate')} />
            </Field>
            <Field label={t('portal.requests.fields.window')} htmlFor="req-window">
              {(control) => (
                <Controller
                  control={form.control}
                  name="timeWindow"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {COLLECTION_WINDOWS.map((w) => (
                          <SelectItem key={w} value={w}>
                            {t(`collectionWindow.${w}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
          </div>
          {locations.length > 0 && (
            <Field
              label={t('portal.requests.fields.location')}
              htmlFor="req-location"
              error={errors.locationId?.message}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="locationId"
                  render={({ field }) => (
                    <Select value={field.value ?? ''} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {locations.map((l) => (
                          <SelectItem key={l.id} value={l.id}>
                            {l.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
          )}
          <ToggleRow
            control={form.control}
            name="isExpress"
            label={t('portal.requests.fields.express')}
            hint={t('portal.requests.fields.expressHint')}
          />
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              {t('portal.requests.fields.estimate')}
            </legend>
            <p className="text-muted-foreground -mt-1 text-xs">
              {t('portal.requests.fields.estimateHint')}
            </p>
            {lines.fields.map((line, i) => (
              <div key={line.key} className="flex items-start gap-2">
                <Controller
                  control={form.control}
                  name={`lines.${i}.linenCategoryId`}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger
                        className="flex-1"
                        aria-label={t('portal.requests.fields.category')}
                        aria-invalid={errors.lines?.[i]?.linenCategoryId ? true : undefined}
                      >
                        <SelectValue placeholder={t('portal.requests.fields.category')} />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="w-28"
                  aria-label={t('portal.requests.fields.quantity')}
                  aria-invalid={errors.lines?.[i]?.quantity ? true : undefined}
                  {...form.register(`lines.${i}.quantity`, { valueAsNumber: true })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('portal.requests.removeLine')}
                  onClick={() => lines.remove(i)}
                >
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            {errors.lines?.message && (
              <p className="text-destructive text-xs">{errors.lines.message}</p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={!categories.length}
              onClick={() => lines.append({ linenCategoryId: '', quantity: 1 })}
            >
              <PlusIcon /> {t('portal.requests.addLine')}
            </Button>
          </fieldset>
          <Field
            label={t('portal.requests.fields.notes')}
            htmlFor="req-notes"
            error={errors.notes?.message}
          >
            <Textarea rows={3} {...form.register('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="portal-request" loading={create.isPending}>
            {t('portal.requests.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
