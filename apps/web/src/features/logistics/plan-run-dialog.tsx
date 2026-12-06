import { zodResolver } from '@hookform/resolvers/zod';
import {
  runCreateSchema,
  type OrderSummaryDto,
  type RunDetailDto,
  type StopType,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownIcon, ArrowUpIcon, PackageCheckIcon, TruckIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useBranches } from '@/features/admin-queries';
import { invalidateOperations, opsKeys, todayInZone, useVehicles } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useBranchDrivers } from './utils';

type FormValues = z.input<typeof runCreateSchema>;
const NO_VEHICLE = '__none';

const ELIGIBLE: Record<StopType, string> = {
  COLLECTION: 'SCHEDULED_COLLECTION',
  DELIVERY: 'READY_FOR_DELIVERY,PARTIALLY_DELIVERED',
};

function useEligibleOrders(type: StopType, branchId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...opsKeys.orders, 'eligible', type, branchId],
    queryFn: ({ signal }) =>
      api<Paginated<OrderSummaryDto>>('/orders', {
        signal,
        query: {
          status: ELIGIBLE[type],
          branchId,
          // Orders already waiting on a planned or running run cannot be added to another one.
          notOnRun: true,
          pageSize: 100,
          sort: 'dueAt',
          order: 'asc',
        },
      }).then((r) => r.data),
    enabled: enabled && Boolean(branchId),
  });
}

export function PlanRunDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { user, tenant } = useSession();
  const branches = useBranches();
  const vehicles = useVehicles();
  const usableBranches = React.useMemo(
    () =>
      (branches.data ?? []).filter(
        (b) => b.isActive && (user.allBranches || user.branchIds.includes(b.id)),
      ),
    [branches.data, user.allBranches, user.branchIds],
  );

  const form = useForm<FormValues>({
    resolver: zodResolver(runCreateSchema),
    defaultValues: {
      branchId: '',
      scheduledDate: todayInZone(tenant.settings.timezone),
      driverId: '',
      vehicleId: null,
      notes: '',
      stops: [],
    },
  });
  const { errors } = form.formState;
  const branchId = form.watch('branchId');
  const stops = form.watch('stops');
  const drivers = useBranchDrivers(branchId || undefined);

  // Preselect the only branch the user can plan for.
  React.useEffect(() => {
    if (open && !form.getValues('branchId') && usableBranches.length === 1)
      form.setValue('branchId', usableBranches[0]!.id);
  }, [open, usableBranches, form]);

  const canListOrders = can('orders.view');
  const collections = useEligibleOrders('COLLECTION', branchId, open && canListOrders);
  const deliveries = useEligibleOrders('DELIVERY', branchId, open && canListOrders);
  const ordersById = React.useMemo(() => {
    const map = new Map<string, OrderSummaryDto>();
    for (const o of [...(collections.data ?? []), ...(deliveries.data ?? [])]) map.set(o.id, o);
    return map;
  }, [collections.data, deliveries.data]);

  const toggle = (orderId: string, type: StopType, checked: boolean) => {
    const current = form.getValues('stops');
    const next = checked
      ? [...current, { orderId, type }]
      : current.filter((s) => !(s.orderId === orderId && s.type === type));
    form.setValue('stops', next, { shouldValidate: form.formState.isSubmitted });
  };
  const move = (index: number, delta: -1 | 1) => {
    const next = [...form.getValues('stops')];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    form.setValue('stops', next);
  };

  const create = useMutation({
    mutationFn: (values: FormValues) =>
      api<RunDetailDto>('/runs', { method: 'POST', body: values }),
    onSuccess: (run) => {
      invalidateOperations(qc);
      toast.success(t('logistics.plan.created', { number: run.runNumber }));
      onOpenChange(false);
      form.reset({ ...form.getValues(), stops: [], notes: '' });
      void navigate(`/logistics/runs/${run.id}`);
    },
    onError: (err) => showApiError(err, form),
  });

  const changeBranch = (id: string) => {
    form.setValue('branchId', id, { shouldValidate: form.formState.isSubmitted });
    // Orders and drivers belong to a branch; a new branch starts a new selection.
    form.setValue('stops', []);
    form.setValue('driverId', '');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('logistics.plan.title')}</DialogTitle>
          <DialogDescription>{t('logistics.plan.description')}</DialogDescription>
        </DialogHeader>
        <form
          id="plan-run"
          className="grid gap-4"
          noValidate
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('logistics.fields.branch')}
              htmlFor="run-branch"
              error={errors.branchId?.message}
              required
            >
              {(control) => (
                <Select value={branchId} onValueChange={changeBranch}>
                  <SelectTrigger {...control} className="w-full">
                    <SelectValue placeholder={t('logistics.plan.selectBranch')} />
                  </SelectTrigger>
                  <SelectContent>
                    {usableBranches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field
              label={t('logistics.fields.date')}
              htmlFor="run-date"
              error={errors.scheduledDate?.message}
              required
            >
              <Input type="date" {...form.register('scheduledDate')} />
            </Field>
            <Field
              label={t('logistics.fields.driver')}
              htmlFor="run-driver"
              error={errors.driverId?.message}
              hint={drivers.data?.length === 0 ? t('logistics.plan.noDrivers') : undefined}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="driverId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={!branchId}>
                      <SelectTrigger {...control} className="w-full">
                        <SelectValue placeholder={t('logistics.plan.selectDriver')} />
                      </SelectTrigger>
                      <SelectContent>
                        {drivers.data?.map((d) => (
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
            <Field
              label={t('logistics.fields.vehicle')}
              htmlFor="run-vehicle"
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
                        {vehicles.data?.map((v) => (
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
          </div>

          {!canListOrders ? (
            <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
              {t('logistics.plan.noOrderAccess')}
            </p>
          ) : !branchId ? (
            <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
              {t('logistics.plan.pickBranchFirst')}
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <OrderPicker
                title={t('logistics.plan.collections')}
                icon={PackageCheckIcon}
                type="COLLECTION"
                orders={collections.data}
                loading={collections.isLoading}
                empty={t('logistics.plan.noCollections')}
                selected={stops}
                onToggle={toggle}
              />
              <OrderPicker
                title={t('logistics.plan.deliveries')}
                icon={TruckIcon}
                type="DELIVERY"
                orders={deliveries.data}
                loading={deliveries.isLoading}
                empty={t('logistics.plan.noDeliveries')}
                selected={stops}
                onToggle={toggle}
              />
            </div>
          )}

          <section aria-labelledby="run-sequence" className="grid gap-2">
            <h3 id="run-sequence" className="text-sm font-medium">
              {t('logistics.plan.sequence', { count: stops.length })}
            </h3>
            {stops.length === 0 ? (
              <p
                className={cn('text-muted-foreground text-sm', errors.stops && 'text-destructive')}
              >
                {errors.stops?.message ?? t('logistics.plan.sequenceEmpty')}
              </p>
            ) : (
              <ol className="divide-y rounded-lg border">
                {stops.map((s, i) => {
                  const o = ordersById.get(s.orderId);
                  return (
                    <li
                      key={`${s.orderId}:${s.type}`}
                      className="flex items-center gap-3 px-3 py-2 text-sm"
                    >
                      <span className="bg-muted tabular flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium">
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">
                          {o?.customer.name ?? s.orderId}
                          {o?.location ? (
                            <span className="text-muted-foreground font-normal">
                              {' '}
                              · {o.location.name}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {t(`stopType.${s.type}`)} · {o?.orderNumber}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('logistics.plan.moveUp')}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('logistics.plan.moveDown')}
                        disabled={i === stops.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDownIcon />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('logistics.plan.removeStop')}
                        onClick={() => toggle(s.orderId, s.type, false)}
                      >
                        <XIcon />
                      </Button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <Field
            label={t('logistics.fields.notes')}
            htmlFor="run-notes"
            error={errors.notes?.message}
          >
            <Textarea rows={2} {...form.register('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="plan-run" loading={create.isPending}>
            {t('logistics.plan.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OrderPicker({
  title,
  icon: Icon,
  type,
  orders,
  loading,
  empty,
  selected,
  onToggle,
}: {
  title: string;
  icon: typeof TruckIcon;
  type: StopType;
  orders: OrderSummaryDto[] | undefined;
  loading: boolean;
  empty: string;
  selected: { orderId: string; type: StopType }[];
  onToggle: (orderId: string, type: StopType, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <fieldset className="min-w-0 rounded-lg border">
      <legend className="ml-3 flex items-center gap-1.5 px-1 text-sm font-medium">
        <Icon className="text-muted-foreground size-4" /> {title}
        {orders && <Badge variant="secondary">{orders.length}</Badge>}
      </legend>
      <div className="max-h-64 overflow-y-auto p-1">
        {loading ? (
          <div className="grid gap-2 p-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : !orders?.length ? (
          <p className="text-muted-foreground p-3 text-sm">{empty}</p>
        ) : (
          orders.map((o) => {
            const checked = selected.some((s) => s.orderId === o.id && s.type === type);
            const id = `pick-${type}-${o.id}`;
            return (
              <label
                key={o.id}
                htmlFor={id}
                className="hover:bg-muted flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 text-sm"
              >
                <Checkbox
                  id={id}
                  className="mt-0.5"
                  checked={checked}
                  onCheckedChange={(v) => onToggle(o.id, type, Boolean(v))}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{o.customer.name}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {o.orderNumber}
                    {o.location ? ` · ${o.location.name}` : ''} ·{' '}
                    {t('logistics.pieces', { count: o.pieces })}
                    {o.dueAt ? ` · ${t('logistics.due', { date: f.dateTime(o.dueAt) })}` : ''}
                  </span>
                </span>
                {o.status === 'PARTIALLY_DELIVERED' && (
                  <Badge variant="warning">{t('orderStatus.PARTIALLY_DELIVERED')}</Badge>
                )}
              </label>
            );
          })
        )}
      </div>
    </fieldset>
  );
}
