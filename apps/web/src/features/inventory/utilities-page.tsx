import { zodResolver } from '@hookform/resolvers/zod';
import {
  UTILITY_TYPES,
  utilityReadingInputSchema,
  type UtilityReadingDto,
  type UtilitySummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { GaugeIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { useAuth, useSession } from '@/features/auth/auth-context';
import { dateOnlyAsInstant } from '@/features/finance/money';
import { todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ALL, BranchSelect } from './common';
import { invalidateCosts, invKeys, useBranchOptions } from './queries';

type FormValues = z.input<typeof utilityReadingInputSchema>;

function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function useMeterFormat() {
  const { t, i18n } = useTranslation();
  return React.useMemo(() => {
    const fmt = new Intl.NumberFormat(i18n.language === 'sw' ? 'sw-TZ' : 'en-US', {
      maximumFractionDigits: 2,
    });
    return (value: string | number, unit: 'kWh' | 'm3') =>
      t(`utilities.unitValue.${unit}`, { value: fmt.format(Number(value)) });
  }, [t, i18n.language]);
}

export function UtilitiesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const meter = useMeterFormat();
  const { canAny } = useAuth();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [branchId, setBranchId] = React.useState<string | null>(null);
  const [type, setType] = React.useState(ALL);
  const [from, setFrom] = React.useState(() => shiftDays(today, -89));
  const [to, setTo] = React.useState(today);
  const [adding, setAdding] = React.useState(false);
  const periodValid = Boolean(from && to && from <= to);

  const filters = {
    branchId: branchId ?? undefined,
    type: type === ALL ? undefined : type,
    from: from || undefined,
    to: to || undefined,
  };
  const readings = useQuery({
    queryKey: [...invKeys.readings, 'list', filters],
    queryFn: ({ signal }) =>
      api<{ data: UtilityReadingDto[] }>('/utility-readings', { signal, query: filters }).then(
        (r) => r.data,
      ),
    enabled: periodValid,
    placeholderData: (prev) => prev,
  });
  const summary = useQuery({
    queryKey: [...invKeys.readings, 'summary', { branchId, from, to }],
    queryFn: ({ signal }) =>
      api<UtilitySummaryDto>('/utility-readings/summary', {
        signal,
        query: { branchId: branchId ?? undefined, from, to },
      }),
    enabled: periodValid,
    placeholderData: (prev) => prev,
  });

  // Only the latest reading of a meter can be deleted; the list is newest first per meter.
  const latestIds = React.useMemo(() => {
    const seen = new Map<string, UtilityReadingDto>();
    for (const r of readings.data ?? []) {
      const key = `${r.branch.id}:${r.type}`;
      const cur = seen.get(key);
      if (!cur || r.readingDate > cur.readingDate) seen.set(key, r);
    }
    return new Set([...seen.values()].map((r) => r.id));
  }, [readings.data]);
  const canDelete = canAny(['expenses.edit', 'production.edit']) && to >= today;

  const remove = useMutation({
    mutationFn: (r: UtilityReadingDto) => api(`/utility-readings/${r.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      invalidateCosts(qc, invKeys.readings);
      toast.success(t('utilities.deleted'));
    },
  });

  const columns = React.useMemo<ColumnDef<UtilityReadingDto, unknown>[]>(
    () => [
      {
        id: 'date',
        header: t('utilities.fields.date'),
        cell: ({ row }) => (
          <span className="tabular">{f.date(dateOnlyAsInstant(row.original.readingDate))}</span>
        ),
      },
      {
        id: 'meter',
        header: t('utilities.fields.meter'),
        cell: ({ row: { original: r } }) => (
          <div>
            <Badge variant={r.type === 'ELECTRICITY' ? 'warning' : 'info'}>
              {t(`utilities.type.${r.type}`)}
            </Badge>
            <span className="text-muted-foreground ml-2 text-xs">{r.branch.name}</span>
          </div>
        ),
      },
      {
        id: 'value',
        header: () => <div className="text-right">{t('utilities.fields.meterValue')}</div>,
        cell: ({ row: { original: r } }) => (
          <div className="tabular text-right">{meter(r.meterValue, r.unit)}</div>
        ),
      },
      {
        id: 'consumption',
        header: () => <div className="text-right">{t('utilities.fields.consumption')}</div>,
        cell: ({ row: { original: r } }) => (
          <div className="tabular text-right">
            {r.consumption != null ? (
              <>
                <span className="font-medium">{meter(r.consumption, r.unit)}</span>
                {r.daysSincePrevious != null && (
                  <span className="text-muted-foreground block text-xs">
                    {t('utilities.overDays', { count: r.daysSincePrevious })}
                  </span>
                )}
              </>
            ) : (
              <span className="text-muted-foreground text-xs">{t('utilities.firstReading')}</span>
            )}
          </div>
        ),
      },
      {
        id: 'notes',
        header: t('utilities.fields.notes'),
        cell: ({ row: { original: r } }) => (
          <div className="text-muted-foreground max-w-56 text-xs">
            {r.notes && (
              <div className="truncate" title={r.notes}>
                {r.notes}
              </div>
            )}
            {r.createdBy && <div>{t('utilities.by', { name: r.createdBy.name })}</div>}
          </div>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t('common.moreActions')}</span>,
        cell: ({ row: { original: r } }) =>
          canDelete && latestIds.has(r.id) ? (
            <div className="text-right">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('utilities.deleteLabel', {
                  meter: t(`utilities.type.${r.type}`),
                  branch: r.branch.name,
                })}
                onClick={() =>
                  confirm({
                    title: t('utilities.deleteTitle'),
                    description: t('utilities.deleteDescription', {
                      value: meter(r.meterValue, r.unit),
                      date: f.date(dateOnlyAsInstant(r.readingDate)),
                    }),
                    destructive: true,
                    confirmLabel: t('common.delete'),
                    onConfirm: () =>
                      remove.mutateAsync(r).catch((err: unknown) => {
                        if (err instanceof ApiError && err.code === 'READING_NOT_LATEST')
                          toast.error(t('utilities.notLatest'));
                        else showApiError(err);
                        throw err;
                      }),
                  })
                }
              >
                <Trash2Icon />
              </Button>
            </div>
          ) : null,
      },
    ],
    [t, f, meter, canDelete, latestIds, confirm, remove],
  );

  return (
    <>
      <PageHeader
        title={t('utilities.title')}
        description={t('utilities.description')}
        actions={
          canAny(['expenses.create', 'production.edit']) && (
            <Button onClick={() => setAdding(true)}>
              <PlusIcon /> {t('utilities.add')}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor="util-branch" className="text-muted-foreground text-xs">
            {t('utilities.fields.branch')}
          </Label>
          <BranchSelect
            value={branchId}
            onChange={setBranchId}
            allLabel={t('inventory.allBranches')}
            className="lg:w-48"
            control={{
              id: 'util-branch',
              'aria-invalid': undefined,
              'aria-describedby': undefined,
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="util-type" className="text-muted-foreground text-xs">
            {t('utilities.fields.meter')}
          </Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id="util-type" className="lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('utilities.anyMeter')}</SelectItem>
              {UTILITY_TYPES.map((u) => (
                <SelectItem key={u} value={u}>
                  {t(`utilities.type.${u}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="util-from" className="text-muted-foreground text-xs">
            {t('inventory.from')}
          </Label>
          <Input
            id="util-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            aria-invalid={!periodValid || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="util-to" className="text-muted-foreground text-xs">
            {t('inventory.to')}
          </Label>
          <Input
            id="util-to"
            type="date"
            className="lg:w-40"
            value={to}
            min={from || undefined}
            aria-invalid={!periodValid || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      </div>
      {!periodValid && (
        <p role="alert" className="text-destructive mb-4 text-sm">
          {t('utilities.invalidPeriod')}
        </p>
      )}

      {summary.data && (
        <section aria-label={t('utilities.summaryTitle')} className="mb-4 grid gap-3">
          {summary.data.rows.length === 0 ? null : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {summary.data.rows.map((r) => (
                <Card key={`${r.branch.id}-${r.type}`}>
                  <CardContent>
                    <p className="text-muted-foreground text-[13px]">
                      {t(`utilities.type.${r.type}`)} · {r.branch.name}
                    </p>
                    <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">
                      {meter(r.consumption, r.unit)}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {t('utilities.readingsCount', { count: r.readings })}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <p className="text-muted-foreground text-xs">{t('utilities.measuredNote')}</p>
        </section>
      )}

      {readings.isError ? (
        <ErrorState
          error={readings.error}
          onRetry={() => void readings.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={periodValid ? readings.data : []}
          getRowId={(r) => r.id}
          loading={readings.isFetching}
          empty={
            <EmptyState
              icon={GaugeIcon}
              title={t('utilities.empty')}
              description={t('utilities.emptyDescription')}
            />
          }
        />
      )}
      <ReadingDialog open={adding} defaultBranch={branchId} onClose={() => setAdding(false)} />
      {dialog}
    </>
  );
}

function ReadingDialog({
  open,
  defaultBranch,
  onClose,
}: {
  open: boolean;
  defaultBranch: string | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        {open && <ReadingForm defaultBranch={defaultBranch} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ReadingForm({
  defaultBranch,
  onClose,
}: {
  defaultBranch: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const branches = useBranchOptions();
  const only = branches.data?.length === 1 ? branches.data[0]!.id : '';
  const form = useForm<FormValues>({
    resolver: zodResolver(utilityReadingInputSchema),
    defaultValues: {
      branchId: defaultBranch ?? only,
      type: 'ELECTRICITY',
      readingDate: today,
      meterValue: '',
      notes: '',
    },
  });
  const { errors } = form.formState;
  const type = form.watch('type');

  const save = useMutation({
    mutationFn: (body: FormValues) =>
      api<UtilityReadingDto>('/utility-readings', { method: 'POST', body }),
    onSuccess: () => {
      invalidateCosts(qc, invKeys.readings);
      toast.success(t('utilities.saved'));
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'METER_OUT_OF_ORDER')
        form.setError('meterValue', { message: err.message });
      else if (err instanceof ApiError && err.code === 'READING_EXISTS')
        form.setError('readingDate', { message: t('utilities.readingExists') });
      else showApiError(err, form);
    },
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('utilities.add')}</DialogTitle>
        <DialogDescription>{t('utilities.formDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="reading-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Field
          label={t('utilities.fields.branch')}
          htmlFor="reading-branch"
          error={errors.branchId?.message}
          required
        >
          {(control) => (
            <Controller
              control={form.control}
              name="branchId"
              render={({ field }) => (
                <BranchSelect
                  value={field.value || null}
                  onChange={(v) => field.onChange(v ?? '')}
                  control={control}
                />
              )}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('utilities.fields.meter')}
            htmlFor="reading-type"
            error={errors.type?.message}
            required
          >
            {(control) => (
              <Controller
                control={form.control}
                name="type"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UTILITY_TYPES.map((u) => (
                        <SelectItem key={u} value={u}>
                          {t(`utilities.type.${u}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field
            label={t('utilities.fields.date')}
            htmlFor="reading-date"
            error={errors.readingDate?.message}
            required
          >
            <Input type="date" max={today} {...form.register('readingDate')} />
          </Field>
        </div>
        <Field
          label={t('utilities.fields.meterValueIn', {
            unit: t(`utilities.unit.${type === 'WATER' ? 'm3' : 'kWh'}`),
          })}
          htmlFor="reading-value"
          error={errors.meterValue?.message}
          hint={t('utilities.meterValueHint')}
          required
        >
          <Input inputMode="decimal" autoComplete="off" {...form.register('meterValue')} />
        </Field>
        <Field
          label={t('utilities.fields.notes')}
          htmlFor="reading-notes"
          error={errors.notes?.message}
        >
          <Input {...form.register('notes')} />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="reading-form" loading={save.isPending}>
          {t('utilities.save')}
        </Button>
      </DialogFooter>
    </>
  );
}
