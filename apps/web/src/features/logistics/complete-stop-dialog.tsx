import { zodResolver } from '@hookform/resolvers/zod';
import {
  SIGNATURE_MAX_BYTES,
  stopCompleteSchema,
  type RunDetailDto,
  type RunStopDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2Icon, XCircleIcon } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { submitFieldAction } from '@/features/offline/sync';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { dataUrlBytes } from './images';
import { PhotoCapture } from './photo-capture';
import { SignaturePad } from './signature-pad';
import { baselineCount, previousCount } from './utils';

type FormValues = z.input<typeof stopCompleteSchema>;

function defaults(stop: RunStopDto, canCount: boolean): FormValues {
  return {
    outcome: canCount ? 'COMPLETED' : 'FAILED',
    recipientName: '',
    failureReason: '',
    notes: '',
    partialDelivery: false,
    counts: stop.order.items.map((i) => ({ itemId: i.id, quantity: previousCount(stop, i) })),
  };
}

export function CompleteStopDialog({
  runId,
  stop,
  onClose,
}: {
  runId: string;
  stop: RunStopDto | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(stop)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        {stop && <CompleteStopForm key={stop.id} runId={runId} stop={stop} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function CompleteStopForm({
  runId,
  stop,
  onClose,
}: {
  runId: string;
  stop: RunStopDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { user, tenant } = useSession();
  const [signature, setSignature] = React.useState<string | null>(null);
  const [signatureError, setSignatureError] = React.useState<string | undefined>();
  const [photos, setPhotos] = React.useState<string[]>([]);
  // Counting linen needs linen tracking rights; without them a stop can only be reported failed.
  const canCount = can('linen_tracking.create');
  const form = useForm<FormValues>({
    resolver: zodResolver(stopCompleteSchema),
    defaultValues: defaults(stop, canCount),
  });
  const { errors } = form.formState;
  const outcome = form.watch('outcome');
  const partial = form.watch('partialDelivery');
  const counts = form.watch('counts') ?? [];
  const isDelivery = stop.type === 'DELIVERY';
  const succeeded = outcome === 'COMPLETED';

  const complete = useMutation({
    // Runs offline too: the write is then saved in the outbox instead of waiting here.
    networkMode: 'always',
    mutationFn: (values: FormValues) => {
      // Device time: a stop recorded offline keeps the time it happened, not the time it synced.
      const capturedAt = new Date().toISOString();
      const body = succeeded
        ? {
            ...values,
            failureReason: null,
            signature: signature ?? undefined,
            photos: photos.length ? photos : undefined,
            capturedAt,
          }
        : {
            outcome: 'FAILED' as const,
            failureReason: values.failureReason,
            notes: values.notes,
            capturedAt,
          };
      return submitFieldAction<RunDetailDto>(
        { userId: user.id, tenantId: tenant.id },
        {
          kind: 'stop.complete',
          method: 'POST',
          url: `/runs/${runId}/stops/${stop.id}/complete`,
          body,
          label: {
            key: succeeded
              ? isDelivery
                ? 'offline.kind.delivery'
                : 'offline.kind.collection'
              : 'offline.kind.stopFailed',
            params: { customer: stop.order.customer.name, order: stop.order.orderNumber },
          },
          entity: { type: 'run', id: runId, runId, stopId: stop.id },
        },
      );
    },
    onSuccess: (result) => {
      if (result.queued) {
        toast.success(t('offline.savedOnDevice'), {
          description: t('offline.savedOnDeviceHint'),
        });
        onClose();
        return;
      }
      const run = result.data;
      qc.setQueryData(opsKeys.run(runId), run);
      invalidateOperations(qc);
      toast.success(
        succeeded
          ? t('logistics.complete.done', { customer: stop.order.customer.name })
          : t('logistics.complete.failedRecorded'),
      );
      if (run.status === 'COMPLETED') toast.info(t('logistics.complete.runFinished'));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  const submit = form.handleSubmit((values) => {
    let ok = true;
    if (values.outcome === 'COMPLETED' && isDelivery && !values.recipientName?.trim()) {
      form.setError('recipientName', { message: t('logistics.complete.recipientRequired') });
      ok = false;
    }
    if (values.outcome === 'COMPLETED' && isDelivery && !signature) {
      setSignatureError(t('logistics.signature.required'));
      ok = false;
    } else if (signature && dataUrlBytes(signature) > SIGNATURE_MAX_BYTES) {
      setSignatureError(t('logistics.signature.tooLarge'));
      ok = false;
    }
    if (ok) complete.mutate(values);
  });

  const differs = stop.order.items.some(
    (item, idx) => counts[idx] && Number(counts[idx]!.quantity) !== baselineCount(stop, item),
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {isDelivery
            ? t('logistics.complete.titleDelivery')
            : t('logistics.complete.titleCollection')}
        </DialogTitle>
        <DialogDescription>
          {stop.order.customer.name}
          {stop.order.location ? ` · ${stop.order.location.name}` : ''} · {stop.order.orderNumber}
        </DialogDescription>
      </DialogHeader>
      <form
        id="complete-stop"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
        noValidate
        onSubmit={submit}
      >
        <div
          role="radiogroup"
          aria-label={t('logistics.complete.outcome')}
          className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2"
        >
          {(['COMPLETED', 'FAILED'] as const).map((o) => {
            const active = outcome === o;
            const Icon = o === 'COMPLETED' ? CheckCircle2Icon : XCircleIcon;
            return (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={o === 'COMPLETED' && !canCount}
                onClick={() => form.setValue('outcome', o)}
                className={cn(
                  'focus-visible:ring-ring/40 flex min-h-14 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50',
                  active && o === 'COMPLETED' && 'border-success bg-success/10 text-success',
                  active &&
                    o === 'FAILED' &&
                    'border-destructive bg-destructive/10 text-destructive',
                )}
              >
                <Icon className="size-5" />
                {o === 'COMPLETED'
                  ? isDelivery
                    ? t('logistics.complete.delivered')
                    : t('logistics.complete.collected')
                  : t('logistics.complete.failed')}
              </button>
            );
          })}
        </div>
        {!canCount && (
          <p className="text-muted-foreground text-xs">{t('logistics.complete.noCountRights')}</p>
        )}

        {succeeded ? (
          <>
            <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
              <legend className="mb-1 text-sm font-medium">
                {isDelivery
                  ? t('logistics.complete.countDelivered')
                  : t('logistics.complete.countCollected')}
              </legend>
              <p className="text-muted-foreground text-xs">
                {isDelivery
                  ? t('logistics.complete.countDeliveredHint')
                  : t('logistics.complete.countCollectedHint')}
              </p>
              <ul className="divide-y rounded-lg border">
                {stop.order.items.map((item, idx) => {
                  const id = `count-${item.id}`;
                  const baseline = baselineCount(stop, item);
                  const value = Number(counts[idx]?.quantity);
                  return (
                    <li key={item.id} className="flex items-center gap-3 px-3 py-2">
                      <Label htmlFor={id} className="min-w-0 flex-1 font-normal">
                        <span className="block truncate">{item.label}</span>
                        <span className="text-muted-foreground text-xs">
                          {isDelivery
                            ? t('logistics.complete.received', { count: baseline })
                            : t('logistics.complete.expected', { count: baseline })}
                        </span>
                      </Label>
                      <Input
                        id={id}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        className={cn(
                          'tabular h-11 w-24 text-right text-base',
                          Number.isFinite(value) && value !== baseline && 'border-warning',
                        )}
                        aria-invalid={errors.counts?.[idx]?.quantity ? true : undefined}
                        {...form.register(`counts.${idx}.quantity`, { valueAsNumber: true })}
                      />
                    </li>
                  );
                })}
              </ul>
              {errors.counts && (
                <p className="text-destructive text-xs">{t('logistics.complete.countsInvalid')}</p>
              )}
              {differs && isDelivery && !partial && (
                <p className="bg-warning/15 dark:text-warning rounded-md px-3 py-2 text-xs text-[oklch(0.5_0.12_65)]">
                  {t('logistics.complete.mismatch')}
                </p>
              )}
            </fieldset>

            {isDelivery && (
              <>
                <Field
                  label={t('logistics.fields.recipient')}
                  htmlFor="stop-recipient"
                  error={errors.recipientName?.message}
                  required
                >
                  <Input className="h-11" autoComplete="off" {...form.register('recipientName')} />
                </Field>
                <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                  <div>
                    <Label htmlFor="stop-partial">{t('logistics.complete.partial')}</Label>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {t('logistics.complete.partialHint')}
                    </p>
                  </div>
                  <Controller
                    control={form.control}
                    name="partialDelivery"
                    render={({ field }) => (
                      <Switch
                        id="stop-partial"
                        checked={Boolean(field.value)}
                        onCheckedChange={field.onChange}
                      />
                    )}
                  />
                </div>
              </>
            )}

            <Field
              label={
                isDelivery
                  ? t('logistics.signature.labelDelivery')
                  : t('logistics.signature.labelCollection')
              }
              htmlFor="stop-signature"
              error={signatureError}
              hint={
                isDelivery
                  ? t('logistics.signature.hintDelivery')
                  : t('logistics.signature.hintCollection')
              }
              required={isDelivery}
            >
              {(control) => (
                <SignaturePad
                  id={control.id}
                  invalid={control['aria-invalid']}
                  describedBy={control['aria-describedby']}
                  onChange={(value) => {
                    setSignature(value);
                    if (value) setSignatureError(undefined);
                  }}
                />
              )}
            </Field>

            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t('logistics.photos.label')}</span>
              <p className="text-muted-foreground text-xs">{t('logistics.photos.hint')}</p>
              <PhotoCapture photos={photos} onChange={setPhotos} />
            </div>
          </>
        ) : (
          <Field
            label={t('logistics.fields.failureReason')}
            htmlFor="stop-reason"
            error={errors.failureReason?.message}
            hint={isDelivery ? t('logistics.complete.failedDeliveryHint') : undefined}
            required
          >
            <Input className="h-11" {...form.register('failureReason')} />
          </Field>
        )}

        <Field
          label={t('logistics.fields.notes')}
          htmlFor="stop-notes"
          error={errors.notes?.message}
        >
          <Textarea rows={2} {...form.register('notes')} />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" size="lg" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          form="complete-stop"
          size="lg"
          variant={succeeded ? 'default' : 'destructive'}
          loading={complete.isPending}
        >
          {succeeded ? t('logistics.complete.confirm') : t('logistics.complete.confirmFailed')}
        </Button>
      </DialogFooter>
    </>
  );
}
