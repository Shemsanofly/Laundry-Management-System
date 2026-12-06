import {
  BATCH_STAGES,
  batchCreateSchema,
  STAGE_MACHINE_TYPE,
  type BatchDetailDto,
  type BatchStage,
  type QueueOrderDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ZapIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/common/form-field';
import { Badge } from '@/components/ui/badge';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { OrderStatusBadge, PriorityBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { BranchSelect } from './common';
import {
  invalidateProduction,
  prodKeys,
  useBoard,
  useOperators,
  type BranchOption,
} from './queries';
import { optionalDecimal, showProductionError } from './utils';
import { localizeMessage } from '@/lib/messages';

const NONE = 'none';
const QUEUE: Record<BatchStage, 'wash' | 'dry' | 'iron'> = {
  WASH: 'wash',
  DRY: 'dry',
  IRON: 'iron',
};

interface Picked {
  weightKg: string;
}

/**
 * Plans a batch: one machine load. Orders come from the chosen stage's queue at the branch;
 * machines are limited to operational machines of the right type there.
 */
export function BatchCreateDialog({
  open,
  onOpenChange,
  branches,
  defaultBranchId,
  defaultStage = 'WASH',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branches: BranchOption[];
  defaultBranchId?: string;
  defaultStage?: BatchStage;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();

  const [branchId, setBranchId] = React.useState(defaultBranchId || branches[0]?.id || '');
  const [stage, setStage] = React.useState<BatchStage>(defaultStage);
  const [machineId, setMachineId] = React.useState('');
  const [operatorId, setOperatorId] = React.useState('');
  const [programme, setProgramme] = React.useState('');
  const [weightKg, setWeightKg] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [isRewash, setIsRewash] = React.useState(false);
  const [picked, setPicked] = React.useState<Map<string, Picked>>(new Map());
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (open) {
      setBranchId(defaultBranchId || branches[0]?.id || '');
      setStage(defaultStage);
    }
  }, [open, defaultBranchId, defaultStage, branches]);
  // A different branch or stage means a different queue and machines.
  React.useEffect(() => {
    setPicked(new Map());
    setMachineId('');
    setErrors({});
  }, [branchId, stage]);
  React.useEffect(() => setOperatorId(''), [branchId]);

  const board = useBoard(branchId || undefined);
  const operators = useOperators(branchId || undefined);
  const queue: QueueOrderDto[] = branchId ? (board.data?.queues[QUEUE[stage]] ?? []) : [];
  const machines = (board.data?.machines ?? []).filter(
    (m) => m.branchId === branchId && m.type === STAGE_MACHINE_TYPE[stage],
  );
  const machine = machines.find((m) => m.id === machineId);
  const pickedOrders = queue.filter((o) => picked.has(o.id));
  const estimatedKg = pickedOrders.reduce((n, o) => n + Number(o.estimatedKg), 0);
  const capacity = machine?.capacityKg ? Number(machine.capacityKg) : null;
  const loadKg = weightKg ? Number(weightKg) : estimatedKg;

  // Orders sent back by QC make this a rewash load; the user can still change it.
  const hasRewashOrder =
    stage === 'WASH' && pickedOrders.some((o) => o.status === 'REWASH_REQUIRED');
  React.useEffect(() => {
    if (hasRewashOrder) setIsRewash(true);
  }, [hasRewashOrder]);

  const toggle = (o: QueueOrderDto, on: boolean) =>
    setPicked((prev) => {
      const next = new Map(prev);
      if (on) next.set(o.id, { weightKg: '' });
      else next.delete(o.id);
      return next;
    });

  const create = useMutation({
    mutationFn: (body: unknown) => api<BatchDetailDto>('/batches', { method: 'POST', body }),
    onSuccess: (b) => {
      qc.setQueryData(prodKeys.batch(b.id), b);
      invalidateProduction(qc);
      toast.success(t('production.create.created', { number: b.batchNumber }));
      onOpenChange(false);
      void navigate(`/production/batches/${b.id}`);
    },
    onError: (err) => showProductionError(err, t, qc),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const input = {
      branchId,
      stage,
      isRewash: stage === 'WASH' ? isRewash : false,
      machineId: machineId || null,
      operatorId: operatorId || null,
      programme,
      weightKg: optionalDecimal(weightKg) ?? null,
      notes,
      orders: pickedOrders.map((o) => ({
        orderId: o.id,
        weightKg: optionalDecimal(picked.get(o.id)!.weightKg) ?? null,
      })),
    };
    const parsed = batchCreateSchema.safeParse(input);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        next[key.startsWith('orders.') && issue.path.length > 2 ? key : String(issue.path[0])] ??=
          localizeMessage(issue.message);
      }
      setErrors(next);
      return;
    }
    setErrors({});
    create.mutate(input);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('production.create.title')}</DialogTitle>
          <DialogDescription>{t('production.create.description')}</DialogDescription>
        </DialogHeader>
        <form id="batch-create" noValidate onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {branches.length > 1 && (
              <BranchSelect
                id="bc-branch"
                value={branchId}
                onChange={setBranchId}
                options={branches}
                allowAll={false}
              />
            )}
            <Field label={t('production.fields.stage')} htmlFor="bc-stage" required>
              {(control) => (
                <Select value={stage} onValueChange={(v) => setStage(v as BatchStage)}>
                  <SelectTrigger {...control}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BATCH_STAGES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {t(`production.stage.${s}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field
              label={t('production.fields.machine')}
              htmlFor="bc-machine"
              error={errors.machineId}
              hint={
                machines.length === 0 && !board.isLoading
                  ? t('production.create.noMachines', {
                      type: t(`production.machineType.${STAGE_MACHINE_TYPE[stage]}`),
                    })
                  : t('production.create.machineHint')
              }
            >
              {(control) => (
                <Select
                  value={machineId || NONE}
                  onValueChange={(v) => setMachineId(v === NONE ? '' : v)}
                >
                  <SelectTrigger {...control}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t('production.create.machineLater')}</SelectItem>
                    {machines.map((m) => (
                      <SelectItem key={m.id} value={m.id} disabled={m.status !== 'OPERATIONAL'}>
                        {m.code} · {m.name}
                        {m.capacityKg &&
                          ` · ${t('production.kg', { value: f.number(Number(m.capacityKg)) })}`}
                        {m.status !== 'OPERATIONAL'
                          ? ` — ${t(`production.machineStatus.${m.status}`)}`
                          : m.currentBatch
                            ? ` — ${t('production.machine.runningBatch', { number: m.currentBatch.batchNumber })}`
                            : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            {can('employees.view') && (
              <Field
                label={t('production.fields.operator')}
                htmlFor="bc-operator"
                error={errors.operatorId}
              >
                {(control) => (
                  <Select
                    value={operatorId || NONE}
                    onValueChange={(v) => setOperatorId(v === NONE ? '' : v)}
                  >
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>{t('production.create.noOperator')}</SelectItem>
                      {(operators.data ?? []).map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.name}
                          {e.jobTitle && ` · ${e.jobTitle}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            )}
            <Field
              label={t('production.fields.programme')}
              htmlFor="bc-programme"
              error={errors.programme}
            >
              <Input
                value={programme}
                maxLength={80}
                onChange={(e) => setProgramme(e.target.value)}
                placeholder={t('production.create.programmePlaceholder')}
              />
            </Field>
            <Field
              label={t('production.fields.weightKg')}
              htmlFor="bc-weight"
              error={errors.weightKg}
              hint={t('production.create.weightHint')}
            >
              <Input
                inputMode="decimal"
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
              />
            </Field>
          </div>

          {stage === 'WASH' && (
            <div className="flex items-center gap-2">
              <Switch id="bc-rewash" checked={isRewash} onCheckedChange={setIsRewash} />
              <Label htmlFor="bc-rewash" className="font-normal">
                {t('production.create.rewash')}
              </Label>
            </div>
          )}

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              {t('production.create.orders', { stage: t(`production.stage.${stage}`) })}
            </legend>
            {errors.orders && (
              <p role="alert" className="text-destructive text-xs">
                {errors.orders}
              </p>
            )}
            {!branchId ? (
              <p className="text-muted-foreground text-sm">{t('production.chooseBranch')}</p>
            ) : queue.length === 0 ? (
              <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-center text-sm">
                {board.isLoading ? t('common.loading') : t('production.create.queueEmpty')}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {queue.map((o) => {
                  const on = picked.has(o.id);
                  return (
                    <li key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                      <Checkbox
                        id={`bc-o-${o.id}`}
                        checked={on}
                        onCheckedChange={(v) => toggle(o, v === true)}
                        className="size-5"
                      />
                      <label htmlFor={`bc-o-${o.id}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{o.orderNumber}</span>
                          <PriorityBadge priority={o.priority} />
                          {o.isExpress && (
                            <Badge variant="warning">
                              <ZapIcon aria-hidden /> {t('production.express')}
                            </Badge>
                          )}
                          {o.isOverdue && (
                            <Badge variant="destructive">{t('production.overdue')}</Badge>
                          )}
                          {o.status === 'REWASH_REQUIRED' && <OrderStatusBadge status={o.status} />}
                        </span>
                        <span className="text-muted-foreground block text-xs">
                          {o.customer.name} ·{' '}
                          {t('production.queue.piecesKg', {
                            pieces: f.number(o.pieces),
                            kg: f.number(Number(o.estimatedKg)),
                          })}
                        </span>
                      </label>
                      {on && (
                        <div className="flex items-center gap-1.5">
                          <Label htmlFor={`bc-w-${o.id}`} className="text-xs font-normal">
                            {t('production.create.orderWeight')}
                          </Label>
                          <Input
                            id={`bc-w-${o.id}`}
                            inputMode="decimal"
                            className="h-9 w-24"
                            value={picked.get(o.id)!.weightKg}
                            aria-invalid={
                              errors[`orders.${pickedOrders.indexOf(o)}.weightKg`]
                                ? true
                                : undefined
                            }
                            onChange={(e) =>
                              setPicked((prev) =>
                                new Map(prev).set(o.id, { weightKg: e.target.value }),
                              )
                            }
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {pickedOrders.length > 0 && (
              <p className="text-muted-foreground text-xs" aria-live="polite">
                {t('production.create.selection', {
                  count: pickedOrders.length,
                  kg: f.number(Math.round(estimatedKg * 10) / 10),
                })}
                {capacity != null && loadKg > capacity && (
                  <span className="text-destructive ml-1 font-medium">
                    {t('production.create.overCapacity', {
                      capacity: f.number(capacity),
                    })}
                  </span>
                )}
              </p>
            )}
          </fieldset>

          <Field label={t('production.fields.notes')} htmlFor="bc-notes" error={errors.notes}>
            <Textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="batch-create"
            loading={create.isPending}
            disabled={!branchId || pickedOrders.length === 0}
          >
            {t('production.create.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
