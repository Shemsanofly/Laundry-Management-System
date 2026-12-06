import { zodResolver } from '@hookform/resolvers/zod';
import { runUpdateSchema, type RunDetailDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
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
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { invalidateOperations, opsKeys, useVehicles } from '@/features/ops/queries';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useBranchDrivers } from './utils';

type FormValues = z.input<typeof runUpdateSchema>;
const NO_VEHICLE = '__none';

export function EditRunDialog({
  run,
  open,
  onOpenChange,
}: {
  run: RunDetailDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open && <EditRunForm run={run} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function EditRunForm({ run, onClose }: { run: RunDetailDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const drivers = useBranchDrivers(run.branch.id);
  const vehicles = useVehicles();
  const form = useForm<FormValues>({
    resolver: zodResolver(runUpdateSchema),
    defaultValues: {
      scheduledDate: run.scheduledDate.slice(0, 10),
      driverId: run.driver.id,
      vehicleId: run.vehicle?.id ?? null,
      notes: run.notes ?? '',
    },
  });
  const { errors } = form.formState;

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      api<RunDetailDto>(`/runs/${run.id}`, { method: 'PATCH', body: values }),
    onSuccess: (updated) => {
      qc.setQueryData(opsKeys.run(run.id), updated);
      invalidateOperations(qc);
      toast.success(t('logistics.edit.saved'));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  // The current driver stays selectable even if the branch list no longer includes them.
  const driverOptions = drivers.data?.some((d) => d.id === run.driver.id)
    ? drivers.data
    : [run.driver, ...(drivers.data ?? [])];

  const vehicleOptions =
    run.vehicle && !vehicles.data?.some((v) => v.id === run.vehicle!.id)
      ? [{ ...run.vehicle, description: null }, ...(vehicles.data ?? [])]
      : (vehicles.data ?? []);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('logistics.edit.title', { number: run.runNumber })}</DialogTitle>
        <DialogDescription>{t('logistics.edit.description')}</DialogDescription>
      </DialogHeader>
      <form
        id="edit-run"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('logistics.fields.date')}
            htmlFor="edit-run-date"
            error={errors.scheduledDate?.message}
            required
          >
            <Input type="date" {...form.register('scheduledDate')} />
          </Field>
          <Field
            label={t('logistics.fields.driver')}
            htmlFor="edit-run-driver"
            error={errors.driverId?.message}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="driverId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...control} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {driverOptions.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.name}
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
          label={t('logistics.fields.vehicle')}
          htmlFor="edit-run-vehicle"
          error={errors.vehicleId?.message}
        >
          {(control) => (
            <Controller
              control={form.control}
              name="vehicleId"
              render={({ field }) => (
                <Select
                  value={field.value ?? NO_VEHICLE}
                  onValueChange={(v) => field.onChange(v === NO_VEHICLE ? null : v)}
                >
                  <SelectTrigger {...control} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_VEHICLE}>{t('logistics.noVehicle')}</SelectItem>
                    {vehicleOptions.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.registration}
                        {v.description ? ` · ${v.description}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>
        <Field
          label={t('logistics.fields.notes')}
          htmlFor="edit-run-notes"
          error={errors.notes?.message}
        >
          <Textarea rows={3} {...form.register('notes')} />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="edit-run" loading={save.isPending}>
          {t('common.saveChanges')}
        </Button>
      </DialogFooter>
    </>
  );
}
