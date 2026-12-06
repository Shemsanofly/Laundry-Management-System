import {
  maintenanceCancelSchema,
  maintenanceCompleteSchema,
  maintenanceCreateSchema,
  type MachineDto,
  type MaintenanceDto,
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
import { api } from '@/lib/api';
import { showProductionError } from './badges';
import { invalidateProduction } from './queries';

function issuesToErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const i of issues) out[String(i.path[0])] ??= i.message;
  return out;
}

function useMaintenanceMutation(success: (r: MaintenanceDto) => string, onDone: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api<MaintenanceDto>(`/maintenance${path}`, { method: 'POST', body }),
    onSuccess: (r) => {
      invalidateProduction(qc);
      toast.success(success(r));
      onDone();
    },
    onError: (err) => showProductionError(err, t, qc),
  });
}

/** Start work on open maintenance (the machine goes under maintenance). */
export function useStartMaintenance() {
  const { t } = useTranslation();
  return useMaintenanceMutation(
    (r) => t('machines.maintenanceRecord.startedToast', { title: r.title }),
    () => undefined,
  );
}

// ── Report a breakdown / schedule maintenance ─────────────────────────────

export function NewMaintenanceDialog({
  machine,
  kind,
  open,
  onOpenChange,
}: {
  machine: MachineDto;
  /** A breakdown takes the machine out of service now; scheduled work is planned. */
  kind: 'BREAKDOWN' | 'PLANNED';
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const [type, setType] = React.useState<'SCHEDULED' | 'INSPECTION'>('SCHEDULED');
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [scheduledFor, setScheduledFor] = React.useState(machine.nextMaintenanceDue ?? '');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (open) {
      setType('SCHEDULED');
      setTitle('');
      setDescription('');
      setScheduledFor(machine.nextMaintenanceDue ?? '');
      setErrors({});
    }
  }, [open, machine.nextMaintenanceDue]);

  const breakdown = kind === 'BREAKDOWN';
  const save = useMaintenanceMutation(
    (r) =>
      breakdown
        ? t('machines.maintenanceRecord.breakdownToast', { code: r.machine.code })
        : t('machines.maintenanceRecord.scheduledToast', { title: r.title }),
    () => onOpenChange(false),
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      machineId: machine.id,
      type: breakdown ? 'BREAKDOWN' : type,
      title,
      description,
      scheduledFor: breakdown || !scheduledFor ? null : scheduledFor,
    };
    const parsed = maintenanceCreateSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesToErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    save.mutate({ path: '', body });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {breakdown
              ? t('machines.maintenanceRecord.breakdownTitle', { code: machine.code })
              : t('machines.maintenanceRecord.scheduleTitle', { code: machine.code })}
          </DialogTitle>
          <DialogDescription>
            {breakdown
              ? t('machines.maintenanceRecord.breakdownDescription')
              : t('machines.maintenanceRecord.scheduleDescription')}
          </DialogDescription>
        </DialogHeader>
        <form id="maintenance-form" noValidate onSubmit={submit} className="grid gap-4">
          {!breakdown && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('machines.maintenanceRecord.type')} htmlFor="mr-type" required>
                {(control) => (
                  <Select
                    value={type}
                    onValueChange={(v) => setType(v as 'SCHEDULED' | 'INSPECTION')}
                  >
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SCHEDULED">
                        {t('machines.maintenanceType.SCHEDULED')}
                      </SelectItem>
                      <SelectItem value="INSPECTION">
                        {t('machines.maintenanceType.INSPECTION')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <Field
                label={t('machines.maintenanceRecord.scheduledFor')}
                htmlFor="mr-date"
                error={errors.scheduledFor}
              >
                <Input
                  type="date"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                />
              </Field>
            </div>
          )}
          <Field
            label={
              breakdown
                ? t('machines.maintenanceRecord.problem')
                : t('machines.maintenanceRecord.title')
            }
            htmlFor="mr-title"
            error={errors.title}
            required
          >
            <Input
              value={title}
              maxLength={160}
              autoFocus
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field
            label={t('machines.maintenanceRecord.details')}
            htmlFor="mr-description"
            error={errors.description}
            hint={breakdown ? t('machines.maintenanceRecord.breakdownHint') : undefined}
          >
            <Textarea
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="maintenance-form"
            variant={breakdown ? 'destructive' : 'default'}
            loading={save.isPending}
          >
            {breakdown
              ? t('machines.maintenanceRecord.reportBreakdown')
              : t('machines.maintenanceRecord.schedule')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Complete ──────────────────────────────────────────────────────────────

export function CompleteMaintenanceDialog({
  record,
  onClose,
}: {
  record: MaintenanceDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [resolution, setResolution] = React.useState('');
  const [performedBy, setPerformedBy] = React.useState('');
  const [cost, setCost] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (record) {
      setResolution('');
      setPerformedBy('');
      setCost('');
      setErrors({});
    }
  }, [record]);
  const save = useMaintenanceMutation(
    (r) =>
      r.expense
        ? t('machines.maintenanceRecord.completedWithExpense', { number: r.expense.expenseNumber })
        : t('machines.maintenanceRecord.completedToast', { title: r.title }),
    onClose,
  );
  if (!record) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      version: record.version,
      resolution,
      performedBy,
      cost: cost.trim() ? cost.trim() : null,
    };
    const parsed = maintenanceCompleteSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesToErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    save.mutate({ path: `/${record.id}/complete`, body });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('machines.maintenanceRecord.completeTitle')}</DialogTitle>
          <DialogDescription>
            {t('machines.maintenanceRecord.completeDescription', {
              title: record.title,
              code: record.machine.code,
            })}
          </DialogDescription>
        </DialogHeader>
        <form id="maintenance-complete" noValidate onSubmit={submit} className="grid gap-4">
          <Field
            label={t('machines.maintenanceRecord.resolution')}
            htmlFor="mc-resolution"
            error={errors.resolution}
            required
          >
            <Textarea
              rows={3}
              maxLength={1000}
              autoFocus
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('machines.maintenanceRecord.performedBy')}
              htmlFor="mc-by"
              error={errors.performedBy}
              hint={t('machines.maintenanceRecord.performedByHint')}
            >
              <Input
                value={performedBy}
                maxLength={120}
                onChange={(e) => setPerformedBy(e.target.value)}
              />
            </Field>
            <Field
              label={t('machines.maintenanceRecord.cost')}
              htmlFor="mc-cost"
              error={errors.cost}
            >
              <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
            </Field>
          </div>
          <p className="bg-muted/50 rounded-md border p-3 text-xs">
            {t('machines.maintenanceRecord.costNote')}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="maintenance-complete" loading={save.isPending}>
            {t('machines.maintenanceRecord.complete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Cancel ────────────────────────────────────────────────────────────────

export function CancelMaintenanceDialog({
  record,
  onClose,
}: {
  record: MaintenanceDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string>();
  React.useEffect(() => {
    if (record) {
      setReason('');
      setError(undefined);
    }
  }, [record]);
  const save = useMaintenanceMutation(
    (r) => t('machines.maintenanceRecord.cancelledToast', { title: r.title }),
    onClose,
  );
  if (!record) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { version: record.version, reason };
    const parsed = maintenanceCancelSchema.safeParse(body);
    if (!parsed.success) {
      setError(t('production.batch.reasonRequired'));
      return;
    }
    setError(undefined);
    save.mutate({ path: `/${record.id}/cancel`, body });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('machines.maintenanceRecord.cancelTitle')}</DialogTitle>
          <DialogDescription>
            {t('machines.maintenanceRecord.cancelDescription', { title: record.title })}
          </DialogDescription>
        </DialogHeader>
        <form id="maintenance-cancel" noValidate onSubmit={submit}>
          <Field label={t('production.batch.reason')} htmlFor="mx-reason" error={error} required>
            <Textarea
              rows={2}
              maxLength={255}
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button
            type="submit"
            form="maintenance-cancel"
            variant="destructive"
            loading={save.isPending}
          >
            {t('machines.maintenanceRecord.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
