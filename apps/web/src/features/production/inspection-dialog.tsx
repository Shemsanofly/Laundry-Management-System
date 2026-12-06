import {
  inspectionCreateSchema,
  QC_CHECKLIST,
  type InspectionDto,
  type InspectionResult,
  type OrderDetailDto,
  type QcCheckKey,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2Icon, ImagePlusIcon, XCircleIcon, XIcon } from 'lucide-react';
import * as React from 'react';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { invalidateProduction } from './queries';
import {
  MAX_PHOTOS,
  PHOTO_TYPES,
  photoProblem,
  showProductionError,
  uploadInspectionPhoto,
  useQcOrders,
} from './utils';

type Check = { passed: boolean | null; note: string };
type Defect = { damaged: string; stained: string };

const emptyChecks = () =>
  Object.fromEntries(QC_CHECKLIST.map((k) => [k, { passed: null, note: '' }])) as Record<
    QcCheckKey,
    Check
  >;

function piecesOf(i: OrderDetailDto['items'][number]) {
  return i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected;
}

const count = (v: string) => (v.trim() === '' ? 0 : Number(v));

/**
 * Record an inspection: every checklist item, piece counts and defects per item. Failing
 * sends the order to rewash; passing waits for approval unless the inspector may approve.
 */
export function InspectionDialog({
  open,
  onOpenChange,
  orderId: fixedOrderId,
  branchId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  orderId?: string;
  branchId?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [orderId, setOrderId] = React.useState(fixedOrderId ?? '');
  const [result, setResult] = React.useState<InspectionResult | null>(null);
  const [checks, setChecks] = React.useState(emptyChecks);
  const [inspected, setInspected] = React.useState('');
  const [stained, setStained] = React.useState('');
  const [damaged, setDamaged] = React.useState('');
  const [rewash, setRewash] = React.useState('');
  const [defects, setDefects] = React.useState<Record<string, Defect>>({});
  const [notes, setNotes] = React.useState('');
  const [photos, setPhotos] = React.useState<File[]>([]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const fileInput = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setOrderId(fixedOrderId ?? '');
      setResult(null);
      setChecks(emptyChecks());
      setInspected('');
      setStained('');
      setDamaged('');
      setRewash('');
      setDefects({});
      setNotes('');
      setPhotos([]);
      setErrors({});
    }
  }, [open, fixedOrderId]);

  const orders = useQcOrders(branchId);
  const order = useQuery({
    queryKey: opsKeys.order(orderId),
    queryFn: ({ signal }) => api<OrderDetailDto>(`/orders/${orderId}`, { signal }),
    enabled: open && Boolean(orderId),
  });
  const expected = order.data?.items.reduce((n, i) => n + piecesOf(i), 0);
  const countValue = inspected.trim() === '' ? null : Number(inspected);
  const countMismatch = expected != null && countValue != null && countValue !== expected;

  const save = useMutation({
    mutationFn: async (body: unknown) => {
      const created = await api<InspectionDto>('/inspections', { method: 'POST', body });
      let failed = 0;
      for (const file of photos) {
        try {
          await uploadInspectionPhoto(created.id, file);
        } catch {
          failed += 1;
        }
      }
      return { created, failed };
    },
    onSuccess: ({ created, failed }) => {
      invalidateProduction(qc);
      toast.success(
        created.result === 'FAILED'
          ? t('quality.create.failedToast', { order: created.order.orderNumber })
          : created.awaitingApproval
            ? t('quality.create.awaitingToast', { order: created.order.orderNumber })
            : t('quality.create.releasedToast', { order: created.order.orderNumber }),
      );
      if (failed) toast.error(t('quality.photos.someFailed', { count: failed }));
      onOpenChange(false);
      void navigate(`/quality/${created.id}`);
    },
    onError: (err) => showProductionError(err, t, qc),
  });

  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    const next = [...photos];
    for (const file of Array.from(files)) {
      const problem = photoProblem(file);
      if (problem) {
        toast.error(t(`quality.photos.${problem}`), { description: file.name });
        continue;
      }
      if (next.length >= MAX_PHOTOS) {
        toast.error(t('quality.photos.limit', { count: MAX_PHOTOS }));
        break;
      }
      next.push(file);
    }
    setPhotos(next);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!orderId) next.orderId = t('quality.create.chooseOrder');
    if (!result) next.result = t('quality.create.chooseResult');
    for (const k of QC_CHECKLIST)
      if (checks[k].passed === null) next.checklist = t('quality.create.answerAll');
    const defectList: { itemId: string; type: 'DAMAGED' | 'STAINED'; quantity: number }[] = [];
    for (const [itemId, d] of Object.entries(defects)) {
      if (count(d.damaged) > 0)
        defectList.push({ itemId, type: 'DAMAGED', quantity: count(d.damaged) });
      if (count(d.stained) > 0)
        defectList.push({ itemId, type: 'STAINED', quantity: count(d.stained) });
    }
    const body = {
      orderId,
      result: result ?? 'PASSED',
      checklist: QC_CHECKLIST.map((key) => ({
        key,
        passed: checks[key].passed ?? false,
        note: checks[key].note,
      })),
      piecesInspected: countValue,
      stainedPieces: count(stained),
      damagedPieces: count(damaged),
      rewashPieces: count(rewash),
      notes,
      defects: defectList,
    };
    const parsed = inspectionCreateSchema.safeParse(body);
    if (!parsed.success) {
      for (const i of parsed.error.issues) {
        const key = i.path[0] === 'defects' ? 'defects' : String(i.path[0]);
        next[key] ??= i.message;
      }
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    save.mutate(body);
  };

  const setCheck = (k: QcCheckKey, patch: Partial<Check>) =>
    setChecks((c) => ({ ...c, [k]: { ...c[k], ...patch } }));
  const setDefect = (itemId: string, patch: Partial<Defect>) =>
    setDefects((d) => ({
      ...d,
      [itemId]: { damaged: '', stained: '', ...d[itemId], ...patch },
    }));

  const qcOrders = orders.data?.data ?? [];
  const fixedOrder = fixedOrderId ? order.data : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('quality.create.title')}</DialogTitle>
          <DialogDescription>
            {can('quality.approve')
              ? t('quality.create.descriptionApprover')
              : t('quality.create.description')}
          </DialogDescription>
        </DialogHeader>
        <form id="inspection-form" noValidate onSubmit={submit} className="grid gap-5">
          {fixedOrderId ? (
            <p className="text-sm">
              <span className="text-muted-foreground">{t('production.fields.order')}: </span>
              <span className="font-medium">
                {fixedOrder
                  ? `${fixedOrder.orderNumber} · ${fixedOrder.customer.name}`
                  : t('common.loading')}
              </span>
            </p>
          ) : (
            <Field
              label={t('production.fields.order')}
              htmlFor="qc-order"
              error={errors.orderId}
              required
            >
              {(control) => (
                <Select
                  value={orderId}
                  onValueChange={(v) => {
                    setOrderId(v);
                    setDefects({});
                  }}
                >
                  <SelectTrigger {...control}>
                    <SelectValue
                      placeholder={
                        orders.isPending
                          ? t('common.loading')
                          : qcOrders.length
                            ? t('quality.create.chooseOrder')
                            : t('quality.waiting.empty')
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {qcOrders.map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.orderNumber} · {o.customer.name} ·{' '}
                        {t('quality.pieces', { count: o.pieces })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          )}

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              {t('quality.create.result')}
              <span className="text-destructive" aria-hidden>
                *
              </span>
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(['PASSED', 'FAILED'] as const).map((r) => (
                <label
                  key={r}
                  className={cn(
                    'has-[:focus-visible]:ring-ring/50 flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:focus-visible]:ring-[3px]',
                    result === r &&
                      (r === 'PASSED'
                        ? 'border-success bg-success/5'
                        : 'border-destructive bg-destructive/5'),
                  )}
                >
                  <input
                    type="radio"
                    name="qc-result"
                    value={r}
                    checked={result === r}
                    onChange={() => setResult(r)}
                    className="mt-1"
                    aria-describedby={errors.result ? 'qc-result-error' : undefined}
                  />
                  <span className="grid gap-0.5">
                    <span className="flex items-center gap-1.5 font-medium">
                      {r === 'PASSED' ? (
                        <CheckCircle2Icon className="size-4" aria-hidden />
                      ) : (
                        <XCircleIcon className="size-4" aria-hidden />
                      )}
                      {t(`quality.result.${r}`)}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {t(`quality.create.resultHint.${r}`)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {errors.result && (
              <p id="qc-result-error" className="text-destructive text-xs">
                {errors.result}
              </p>
            )}
          </fieldset>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">{t('quality.checklist.title')}</legend>
            {errors.checklist && (
              <p role="alert" className="text-destructive text-xs">
                {errors.checklist}
              </p>
            )}
            <div className="divide-y rounded-lg border">
              {QC_CHECKLIST.map((k) => (
                <div key={k} className="grid gap-2 p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div>
                    <p id={`qc-${k}-label`} className="text-sm font-medium">
                      {t(`quality.checklist.${k}`)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {t(`quality.checklist.hint.${k}`)}
                    </p>
                  </div>
                  <div role="radiogroup" aria-labelledby={`qc-${k}-label`} className="flex gap-1.5">
                    {([true, false] as const).map((pass) => (
                      <label
                        key={String(pass)}
                        className={cn(
                          'has-[:focus-visible]:ring-ring/50 flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm has-[:focus-visible]:ring-[3px]',
                          checks[k].passed === pass &&
                            (pass
                              ? 'border-success bg-success/10'
                              : 'border-destructive bg-destructive/10'),
                        )}
                      >
                        <input
                          type="radio"
                          name={`qc-${k}`}
                          checked={checks[k].passed === pass}
                          onChange={() => setCheck(k, { passed: pass })}
                        />
                        {pass ? t('quality.checklist.pass') : t('quality.checklist.fail')}
                      </label>
                    ))}
                  </div>
                  {checks[k].passed === false && (
                    <div className="sm:col-span-2">
                      <Label htmlFor={`qc-${k}-note`} className="sr-only">
                        {t('quality.checklist.noteFor', { item: t(`quality.checklist.${k}`) })}
                      </Label>
                      <Input
                        id={`qc-${k}-note`}
                        maxLength={255}
                        placeholder={t('quality.checklist.notePlaceholder')}
                        value={checks[k].note}
                        onChange={(e) => setCheck(k, { note: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </fieldset>

          <fieldset className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">{t('quality.create.counts')}</legend>
            <Field
              label={t('quality.fields.piecesInspected')}
              htmlFor="qc-inspected"
              error={errors.piecesInspected}
              hint={
                expected != null
                  ? countMismatch
                    ? t('quality.create.countMismatch', { expected })
                    : t('quality.create.expected', { expected })
                  : undefined
              }
            >
              <Input
                type="number"
                min={0}
                inputMode="numeric"
                value={inspected}
                onChange={(e) => setInspected(e.target.value)}
              />
            </Field>
            <Field
              label={t('quality.fields.rewashPieces')}
              htmlFor="qc-rewash"
              error={errors.rewashPieces}
              required={result === 'FAILED'}
            >
              <Input
                type="number"
                min={0}
                inputMode="numeric"
                value={rewash}
                onChange={(e) => setRewash(e.target.value)}
              />
            </Field>
            <Field
              label={t('quality.fields.stainedPieces')}
              htmlFor="qc-stained"
              error={errors.stainedPieces}
            >
              <Input
                type="number"
                min={0}
                inputMode="numeric"
                value={stained}
                onChange={(e) => setStained(e.target.value)}
              />
            </Field>
            <Field
              label={t('quality.fields.damagedPieces')}
              htmlFor="qc-damaged"
              error={errors.damagedPieces}
            >
              <Input
                type="number"
                min={0}
                inputMode="numeric"
                value={damaged}
                onChange={(e) => setDamaged(e.target.value)}
              />
            </Field>
            {result === 'FAILED' && (
              <p className="text-muted-foreground text-xs sm:col-span-2">
                {t('quality.create.failedNeedsCounts')}
              </p>
            )}
          </fieldset>

          {orderId && (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">{t('quality.defects.title')}</legend>
              <p className="text-muted-foreground text-xs">{t('quality.defects.description')}</p>
              {errors.defects && (
                <p role="alert" className="text-destructive text-xs">
                  {errors.defects}
                </p>
              )}
              {!order.data ? (
                <Skeleton className="h-20" />
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-muted-foreground text-xs">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left font-medium">
                          {t('quality.defects.item')}
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          {t('production.fields.pieces')}
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          {t('quality.defects.damaged')}
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          {t('quality.defects.stained')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {order.data.items.map((i) => {
                        const label = `${i.linenCategory.name} · ${i.service.name}`;
                        return (
                          <tr key={i.id} className="border-t">
                            <th scope="row" className="px-3 py-2 text-left font-normal">
                              {label}
                            </th>
                            <td className="tabular px-3 py-2 text-right">{piecesOf(i)}</td>
                            {(['damaged', 'stained'] as const).map((kind) => (
                              <td key={kind} className="px-3 py-1.5 text-right">
                                <Input
                                  type="number"
                                  min={0}
                                  max={piecesOf(i)}
                                  inputMode="numeric"
                                  className="ml-auto h-8 w-20 text-right"
                                  aria-label={t(`quality.defects.${kind}For`, { item: label })}
                                  value={defects[i.id]?.[kind] ?? ''}
                                  onChange={(e) => setDefect(i.id, { [kind]: e.target.value })}
                                />
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </fieldset>
          )}

          <Field label={t('quality.fields.notes')} htmlFor="qc-notes" error={errors.notes}>
            <Textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          <div className="grid gap-2">
            <p className="text-sm font-medium">{t('quality.photos.title')}</p>
            <p className="text-muted-foreground text-xs">
              {t('quality.photos.hint', { count: MAX_PHOTOS })}
            </p>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={PHOTO_TYPES.join(',')}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                addPhotos(e.target.files);
                e.target.value = '';
              }}
            />
            {photos.length > 0 && (
              <ul className="grid gap-1 text-sm">
                {photos.map((p, idx) => (
                  <li key={`${p.name}-${idx}`} className="flex items-center gap-2">
                    <span className="truncate">{p.name}</span>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('quality.photos.remove', { name: p.name })}
                      onClick={() => setPhotos((list) => list.filter((_, j) => j !== idx))}
                    >
                      <XIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={photos.length >= MAX_PHOTOS}
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlusIcon /> {t('quality.photos.choose')}
              </Button>
            </div>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="inspection-form" loading={save.isPending}>
            {t('quality.create.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
