import {
  MACHINE_TYPES,
  machineInputSchema,
  machineUpdateSchema,
  type MachineDto,
  type MachineType,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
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
import { api, ApiError } from '@/lib/api';
import { invalidateProduction, prodKeys, type BranchOption } from './queries';
import { showProductionError } from './utils';

type Values = {
  branchId: string;
  code: string;
  name: string;
  type: MachineType;
  capacityKg: string;
  cycleMinutes: string;
  powerKw: string;
  waterLitresPerCycle: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  purchaseDate: string;
  operatingHours: string;
  maintenanceIntervalDays: string;
  nextMaintenanceDue: string;
  notes: string;
  status: 'OPERATIONAL' | 'RETIRED' | '';
};

function initial(m: MachineDto | undefined, branchId: string): Values {
  return {
    branchId: m?.branch.id ?? branchId,
    code: m?.code ?? '',
    name: m?.name ?? '',
    type: m?.type ?? 'WASHER',
    capacityKg: m?.capacityKg ?? '',
    cycleMinutes: m?.cycleMinutes != null ? String(m.cycleMinutes) : '',
    powerKw: m?.powerKw ?? '',
    waterLitresPerCycle: m?.waterLitresPerCycle ?? '',
    manufacturer: m?.manufacturer ?? '',
    model: m?.model ?? '',
    serialNumber: m?.serialNumber ?? '',
    purchaseDate: m?.purchaseDate ?? '',
    operatingHours: m?.operatingHours ?? '',
    maintenanceIntervalDays:
      m?.maintenanceIntervalDays != null ? String(m.maintenanceIntervalDays) : '',
    nextMaintenanceDue: m?.nextMaintenanceDue ?? '',
    notes: m?.notes ?? '',
    status: m?.status === 'OPERATIONAL' || m?.status === 'RETIRED' ? m.status : '',
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());
const int = (v: string) => (v.trim() === '' ? null : Number(v));

/** Create or edit a machine. Ratings feed estimated energy and water costs. */
export function MachineDialog({
  open,
  onOpenChange,
  machine,
  branches,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  machine?: MachineDto;
  branches: BranchOption[];
  onSaved?: (m: MachineDto) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [v, setV] = React.useState<Values>(() => initial(machine, ''));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (open) {
      setV(initial(machine, ''));
      setErrors({});
    }
  }, [open, machine]);
  // Default to the first branch, which may load after the dialog opens.
  const branchId = v.branchId || branches[0]?.id || '';
  const set = (k: keyof Values) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setV((p) => ({ ...p, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: (body: unknown) =>
      machine
        ? api<MachineDto>(`/machines/${machine.id}`, { method: 'PATCH', body })
        : api<MachineDto>('/machines', { method: 'POST', body }),
    onSuccess: (m) => {
      qc.setQueryData(prodKeys.machine(m.id), m);
      invalidateProduction(qc);
      toast.success(
        machine ? t('machines.saved', { code: m.code }) : t('machines.created', { code: m.code }),
      );
      onOpenChange(false);
      onSaved?.(m);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.details.length) {
        setErrors(Object.fromEntries(err.details.map((d) => [d.path.split('.')[0], d.message])));
      }
      if (err instanceof ApiError && err.code === 'DUPLICATE_CODE')
        setErrors((e) => ({ ...e, code: err.message }));
      else showProductionError(err, t, qc);
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      branchId,
      code: v.code,
      name: v.name,
      type: v.type,
      capacityKg: nul(v.capacityKg),
      cycleMinutes: int(v.cycleMinutes),
      powerKw: nul(v.powerKw),
      waterLitresPerCycle: nul(v.waterLitresPerCycle),
      manufacturer: v.manufacturer,
      model: v.model,
      serialNumber: v.serialNumber,
      purchaseDate: nul(v.purchaseDate),
      ...(v.operatingHours.trim() ? { operatingHours: v.operatingHours.trim() } : {}),
      maintenanceIntervalDays: int(v.maintenanceIntervalDays),
      nextMaintenanceDue: nul(v.nextMaintenanceDue),
      notes: v.notes,
      ...(machine ? { version: machine.version, ...(v.status ? { status: v.status } : {}) } : {}),
    };
    const parsed = (machine ? machineUpdateSchema : machineInputSchema).safeParse(body);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    setErrors({});
    save.mutate(body);
  };

  const text = (
    k: keyof Values,
    label: string,
    opts: { required?: boolean; hint?: string; decimal?: boolean; type?: string } = {},
  ) => (
    <Field
      label={label}
      htmlFor={`m-${k}`}
      error={errors[k]}
      required={opts.required}
      hint={opts.hint}
    >
      <Input
        type={opts.type ?? 'text'}
        inputMode={opts.decimal ? 'decimal' : undefined}
        value={v[k]}
        onChange={set(k)}
      />
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {machine ? t('machines.editTitle', { code: machine.code }) : t('machines.add')}
          </DialogTitle>
          <DialogDescription>{t('machines.formDescription')}</DialogDescription>
        </DialogHeader>
        <form id="machine-form" noValidate onSubmit={submit} className="grid gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {text('code', t('machines.fields.code'), { required: true })}
            {text('name', t('machines.fields.name'), { required: true })}
            <Field label={t('machines.fields.type')} htmlFor="m-type" required>
              {(control) => (
                <Select
                  value={v.type}
                  onValueChange={(x) => setV((p) => ({ ...p, type: x as MachineType }))}
                >
                  <SelectTrigger {...control}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MACHINE_TYPES.map((x) => (
                      <SelectItem key={x} value={x}>
                        {t(`production.machineType.${x}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field
              label={t('machines.fields.branch')}
              htmlFor="m-branch"
              error={errors.branchId}
              required
            >
              {(control) => (
                <Select
                  value={branchId}
                  onValueChange={(x) => setV((p) => ({ ...p, branchId: x }))}
                >
                  <SelectTrigger {...control}>
                    <SelectValue placeholder={t('production.chooseBranch')} />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                    {machine && !branches.some((b) => b.id === machine.branch.id) && (
                      <SelectItem value={machine.branch.id}>{machine.branch.name}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              )}
            </Field>
            {machine && v.status && (
              <Field
                label={t('machines.fields.status')}
                htmlFor="m-status"
                hint={t('machines.statusHint')}
              >
                {(control) => (
                  <Select
                    value={v.status}
                    onValueChange={(x) =>
                      setV((p) => ({ ...p, status: x as 'OPERATIONAL' | 'RETIRED' }))
                    }
                  >
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="OPERATIONAL">
                        {t('production.machineStatus.OPERATIONAL')}
                      </SelectItem>
                      <SelectItem value="RETIRED">
                        {t('production.machineStatus.RETIRED')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
            )}
          </div>

          <fieldset className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">{t('machines.ratings')}</legend>
            <p className="text-muted-foreground -mt-1 text-xs sm:col-span-2">
              {t('machines.ratingsHint')}
            </p>
            {text('capacityKg', t('machines.fields.capacityKg'), { decimal: true })}
            {text('cycleMinutes', t('machines.fields.cycleMinutes'), {
              type: 'number',
              hint: t('machines.cycleHint'),
            })}
            {text('powerKw', t('machines.fields.powerKw'), { decimal: true })}
            {text('waterLitresPerCycle', t('machines.fields.waterLitresPerCycle'), {
              decimal: true,
            })}
          </fieldset>

          <fieldset className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">{t('machines.maintenance')}</legend>
            {text('maintenanceIntervalDays', t('machines.fields.maintenanceIntervalDays'), {
              type: 'number',
            })}
            {text('nextMaintenanceDue', t('machines.fields.nextMaintenanceDue'), { type: 'date' })}
            {text('operatingHours', t('machines.fields.operatingHours'), {
              decimal: true,
              hint: t('machines.hoursHint'),
            })}
          </fieldset>

          <fieldset className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">{t('machines.equipment')}</legend>
            {text('manufacturer', t('machines.fields.manufacturer'))}
            {text('model', t('machines.fields.model'))}
            {text('serialNumber', t('machines.fields.serialNumber'))}
            {text('purchaseDate', t('machines.fields.purchaseDate'), { type: 'date' })}
          </fieldset>

          <Field label={t('machines.fields.notes')} htmlFor="m-notes" error={errors.notes}>
            <Textarea rows={2} maxLength={1000} value={v.notes} onChange={set('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="machine-form" loading={save.isPending}>
            {machine ? t('common.saveChanges') : t('machines.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
