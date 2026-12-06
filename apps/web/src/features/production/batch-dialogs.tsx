import {
  batchCompleteSchema,
  batchConsumptionSchema,
  STAGE_MACHINE_TYPE,
  type BatchDetailDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlusIcon, Trash2Icon } from 'lucide-react';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { invalidateProduction, prodKeys, useMachines, useStockItems } from './queries';
import { optionalDecimal, showProductionError } from './utils';

type Props = { batch: BatchDetailDto; open: boolean; onClose: () => void };

function useBatchAction(batch: BatchDetailDto, onDone: () => void, success: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api<BatchDetailDto>(`/batches/${batch.id}${path}`, { method: 'POST', body }),
    onSuccess: (b) => {
      qc.setQueryData(prodKeys.batch(b.id), b);
      invalidateProduction(qc);
      toast.success(success);
      onDone();
    },
    onError: (err) => showProductionError(err, t, qc),
  });
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const i of issues) out[i.path.map(String).join('.')] ??= i.message;
  return out;
}

// ── Start ─────────────────────────────────────────────────────────────────

export function StartBatchDialog({ batch, open, onClose }: Props) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const [weight, setWeight] = React.useState(batch.weightKg ?? '');
  const [machineId, setMachineId] = React.useState(batch.machine?.id ?? '');
  const [error, setError] = React.useState<string>();
  const machines = useMachines({ branchId: batch.branch.id });
  const options = (machines.data ?? []).filter(
    (m) => m.type === STAGE_MACHINE_TYPE[batch.stage] && m.status === 'OPERATIONAL',
  );
  React.useEffect(() => {
    if (open) {
      setWeight(batch.weightKg ?? '');
      setMachineId(batch.machine?.id ?? '');
      setError(undefined);
    }
  }, [open, batch]);

  const start = useMutation({
    mutationFn: async () => {
      let version = batch.version;
      // A batch planned without a machine gets one first.
      if (machineId && machineId !== batch.machine?.id) {
        const updated = await api<BatchDetailDto>(`/batches/${batch.id}`, {
          method: 'PATCH',
          body: { version, machineId },
        });
        version = updated.version;
      }
      return api<BatchDetailDto>(`/batches/${batch.id}/start`, {
        method: 'POST',
        body: { version, weightKg: optionalDecimal(weight) },
      });
    },
    onSuccess: (b) => {
      qc.setQueryData(prodKeys.batch(b.id), b);
      invalidateProduction(qc);
      toast.success(t('production.batch.startedToast', { number: b.batchNumber }));
      onClose();
    },
    onError: (err) => showProductionError(err, t, qc),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!optionalDecimal(weight)) return setError(t('production.batch.weightRequired'));
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(weight.trim()) || Number(weight) <= 0)
      return setError(t('production.batch.weightInvalid'));
    setError(undefined);
    start.mutate();
  };
  const capacity = options.find((m) => m.id === machineId)?.capacityKg ?? batch.machine?.capacityKg;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('production.batch.startTitle', { number: batch.batchNumber })}
          </DialogTitle>
          <DialogDescription>{t('production.batch.startDescription')}</DialogDescription>
        </DialogHeader>
        <form id="batch-start" noValidate onSubmit={submit} className="grid gap-4">
          {!batch.machine && (
            <Field label={t('production.fields.machine')} htmlFor="bs-machine" required>
              {(control) => (
                <Select value={machineId} onValueChange={setMachineId}>
                  <SelectTrigger {...control} className="h-11">
                    <SelectValue placeholder={t('production.batch.chooseMachine')} />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.code} · {m.name}
                        {m.currentBatch &&
                          ` — ${t('production.machine.runningBatch', { number: m.currentBatch.batchNumber })}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          )}
          <Field
            label={t('production.fields.weightKg')}
            htmlFor="bs-weight"
            error={error}
            required
            hint={
              capacity
                ? t('production.batch.capacityHint', { capacity: f.number(Number(capacity)) })
                : undefined
            }
          >
            <Input
              inputMode="decimal"
              className="h-11 text-base"
              autoFocus
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" size="lg" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="batch-start"
            size="lg"
            loading={start.isPending}
            disabled={!batch.machine && !machineId}
          >
            {t('production.batch.start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Complete ──────────────────────────────────────────────────────────────

export function CompleteBatchDialog({ batch, open, onClose }: Props) {
  const { t } = useTranslation();
  const [weight, setWeight] = React.useState('');
  const [energy, setEnergy] = React.useState('');
  const [water, setWater] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (open) {
      setWeight(batch.weightKg ?? '');
      setEnergy('');
      setWater('');
      setNotes('');
      setErrors({});
    }
  }, [open, batch]);
  const action = useBatchAction(
    batch,
    onClose,
    t('production.batch.completedToast', { number: batch.batchNumber }),
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      version: batch.version,
      weightKg: optionalDecimal(weight),
      energyKwh: optionalDecimal(energy) ?? null,
      waterLitres: optionalDecimal(water) ?? null,
      notes,
    };
    const parsed = batchCompleteSchema.safeParse(body);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    action.mutate({ path: '/complete', body });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('production.batch.completeTitle', { number: batch.batchNumber })}
          </DialogTitle>
          <DialogDescription>{t('production.batch.completeDescription')}</DialogDescription>
        </DialogHeader>
        <form id="batch-complete" noValidate onSubmit={submit} className="grid gap-4">
          <Field
            label={t('production.fields.weightKg')}
            htmlFor="bcm-weight"
            error={errors.weightKg}
            hint={t('production.batch.weightCorrectHint')}
          >
            <Input
              inputMode="decimal"
              className="h-11 text-base"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
          </Field>
          <fieldset className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">
              {t('production.batch.meterReadings')}
            </legend>
            <p className="text-muted-foreground text-xs">{t('production.batch.meterHint')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={t('production.fields.energyKwh')}
                htmlFor="bcm-energy"
                error={errors.energyKwh}
              >
                <Input
                  inputMode="decimal"
                  className="h-11"
                  value={energy}
                  onChange={(e) => setEnergy(e.target.value)}
                />
              </Field>
              <Field
                label={t('production.fields.waterLitres')}
                htmlFor="bcm-water"
                error={errors.waterLitres}
              >
                <Input
                  inputMode="decimal"
                  className="h-11"
                  value={water}
                  onChange={(e) => setWater(e.target.value)}
                />
              </Field>
            </div>
          </fieldset>
          <Field label={t('production.fields.notes')} htmlFor="bcm-notes" error={errors.notes}>
            <Textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" size="lg" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="batch-complete" size="lg" loading={action.isPending}>
            {t('production.batch.complete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Cancel ────────────────────────────────────────────────────────────────

export function CancelBatchDialog({ batch, open, onClose }: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string>();
  React.useEffect(() => {
    if (open) {
      setReason('');
      setError(undefined);
    }
  }, [open]);
  const action = useBatchAction(
    batch,
    onClose,
    t('production.batch.cancelledToast', { number: batch.batchNumber }),
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setError(t('production.batch.reasonRequired'));
    action.mutate({ path: '/cancel', body: { version: batch.version, reason: reason.trim() } });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('production.batch.cancelTitle', { number: batch.batchNumber })}
          </DialogTitle>
          <DialogDescription>
            {batch.status === 'RUNNING'
              ? t('production.batch.cancelRunningDescription')
              : t('production.batch.cancelDescription')}
          </DialogDescription>
        </DialogHeader>
        <form id="batch-cancel" noValidate onSubmit={submit}>
          <Field label={t('production.batch.reason')} htmlFor="bcn-reason" error={error} required>
            <Textarea
              rows={3}
              maxLength={255}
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
            form="batch-cancel"
            variant="destructive"
            loading={action.isPending}
          >
            {t('production.batch.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Chemical consumption ──────────────────────────────────────────────────

interface Line {
  key: number;
  itemId: string;
  quantity: string;
}

export function ConsumptionDialog({ batch, open, onClose }: Props) {
  const { t } = useTranslation();
  const f = useFormatters();
  const items = useStockItems('');
  const nextKey = React.useRef(1);
  const [lines, setLines] = React.useState<Line[]>([{ key: 0, itemId: '', quantity: '' }]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (open) {
      setLines([{ key: 0, itemId: '', quantity: '' }]);
      setErrors({});
    }
  }, [open]);
  const action = useBatchAction(batch, onClose, t('production.batch.chemicalsRecorded'));
  const active = (items.data ?? []).filter((i) => i.isActive);

  const update = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      items: lines
        .filter((l) => l.itemId || l.quantity)
        .map((l) => ({ itemId: l.itemId, quantity: l.quantity.trim() })),
    };
    const parsed = batchConsumptionSchema.safeParse(body);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    action.mutate({ path: '/consumption', body });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t('production.batch.consumptionTitle', { number: batch.batchNumber })}
          </DialogTitle>
          <DialogDescription>{t('production.batch.consumptionDescription')}</DialogDescription>
        </DialogHeader>
        <form id="batch-consume" noValidate onSubmit={submit} className="grid gap-3">
          {errors.items && (
            <p role="alert" className="text-destructive text-xs">
              {errors.items}
            </p>
          )}
          {lines.map((l, idx) => {
            const item = active.find((i) => i.id === l.itemId);
            return (
              <div key={l.key} className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={`cons-item-${l.key}`} className={idx ? 'sr-only' : undefined}>
                    {t('production.batch.item')}
                  </Label>
                  <Select value={l.itemId} onValueChange={(v) => update(l.key, { itemId: v })}>
                    <SelectTrigger
                      id={`cons-item-${l.key}`}
                      className="h-11"
                      aria-invalid={errors[`items.${idx}.itemId`] ? true : undefined}
                    >
                      <SelectValue placeholder={t('production.batch.chooseItem')} />
                    </SelectTrigger>
                    <SelectContent>
                      {active.map((i) => (
                        <SelectItem key={i.id} value={i.id}>
                          {i.name} ({i.sku})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {item && (
                    <p className="text-muted-foreground text-xs">
                      {t('production.batch.inStock', {
                        quantity: f.number(Number(item.quantity)),
                        unit: t(`costing.stockUnit.${item.unit}`, { defaultValue: item.unit }),
                      })}
                    </p>
                  )}
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`cons-qty-${l.key}`} className={idx ? 'sr-only' : undefined}>
                    {t('production.batch.quantity')}
                  </Label>
                  <Input
                    id={`cons-qty-${l.key}`}
                    inputMode="decimal"
                    className="h-11"
                    value={l.quantity}
                    aria-invalid={errors[`items.${idx}.quantity`] ? true : undefined}
                    onChange={(e) => update(l.key, { quantity: e.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11"
                  aria-label={t('production.batch.removeLine')}
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                >
                  <Trash2Icon />
                </Button>
                {(errors[`items.${idx}.itemId`] || errors[`items.${idx}.quantity`]) && (
                  <p className="text-destructive col-span-3 text-xs">
                    {errors[`items.${idx}.itemId`] ?? errors[`items.${idx}.quantity`]}
                  </p>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            disabled={lines.length >= 30}
            onClick={() =>
              setLines((ls) => [...ls, { key: nextKey.current++, itemId: '', quantity: '' }])
            }
          >
            <PlusIcon /> {t('production.batch.addLine')}
          </Button>
          {items.data && active.length === 0 && (
            <p className="text-muted-foreground text-sm">{t('production.batch.noItems')}</p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" size="lg" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="batch-consume" size="lg" loading={action.isPending}>
            {t('production.batch.recordChemicals')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
