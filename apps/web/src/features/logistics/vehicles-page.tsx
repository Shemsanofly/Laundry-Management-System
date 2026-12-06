import { zodResolver } from '@hookform/resolvers/zod';
import { vehicleInputSchema, type VehicleDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftIcon, CarIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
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
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

type FormValues = z.input<typeof vehicleInputSchema>;
const NEW = 'new';

export function VehiclesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const [showInactive, setShowInactive] = React.useState(false);
  const [editing, setEditing] = React.useState<VehicleDto | typeof NEW | null>(null);

  const query = useQuery({
    queryKey: [...opsKeys.vehicles, { includeInactive: showInactive }],
    queryFn: ({ signal }) =>
      api<{ data: VehicleDto[] }>('/vehicles', {
        signal,
        query: { includeInactive: showInactive },
      }).then((r) => r.data),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<VehicleDto, unknown>[]>(
    () => [
      {
        id: 'registration',
        header: t('logistics.vehicles.fields.registration'),
        cell: ({ row }) => (
          <span className="font-mono font-medium">{row.original.registration}</span>
        ),
      },
      {
        id: 'description',
        header: t('logistics.vehicles.fields.description'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.description ?? '—'}</span>
        ),
      },
      {
        id: 'capacity',
        header: t('logistics.vehicles.fields.capacity'),
        cell: ({ row }) => (
          <span className="tabular">
            {row.original.capacityKg
              ? t('logistics.vehicles.kg', { value: f.number(Number(row.original.capacityKg)) })
              : '—'}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('logistics.fields.status'),
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">{t('logistics.vehicles.active')}</Badge>
          ) : (
            <Badge variant="secondary">{t('logistics.vehicles.inactive')}</Badge>
          ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/logistics">
          <ArrowLeftIcon /> {t('logistics.detail.back')}
        </Link>
      </Button>
      <PageHeader
        title={t('logistics.vehicles.title')}
        description={t('logistics.vehicles.description')}
        actions={
          can('vehicles.create') && (
            <Button onClick={() => setEditing(NEW)}>
              <PlusIcon /> {t('logistics.vehicles.add')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex items-center gap-2">
        <Switch id="vehicles-inactive" checked={showInactive} onCheckedChange={setShowInactive} />
        <Label htmlFor="vehicles-inactive" className="font-normal">
          {t('logistics.vehicles.showInactive')}
        </Label>
      </div>
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={query.data}
          getRowId={(v) => v.id}
          loading={query.isFetching}
          onRowClick={can('vehicles.edit') ? (v) => setEditing(v) : undefined}
          empty={
            <EmptyState
              icon={CarIcon}
              title={t('logistics.vehicles.empty')}
              description={t('logistics.vehicles.emptyDescription')}
            />
          }
        />
      )}
      <VehicleDialog vehicle={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function VehicleDialog({
  vehicle,
  onClose,
}: {
  vehicle: VehicleDto | typeof NEW | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(vehicle)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {vehicle && (
          <VehicleForm
            key={vehicle === NEW ? NEW : vehicle.id}
            vehicle={vehicle === NEW ? null : vehicle}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function VehicleForm({ vehicle, onClose }: { vehicle: VehicleDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const form = useForm<FormValues>({
    resolver: zodResolver(vehicleInputSchema),
    defaultValues: {
      registration: vehicle?.registration ?? '',
      description: vehicle?.description ?? '',
      capacityKg: vehicle?.capacityKg ?? null,
      isActive: vehicle?.isActive ?? true,
    },
  });
  const { errors } = form.formState;
  const refresh = () => void qc.invalidateQueries({ queryKey: opsKeys.vehicles });

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      vehicle
        ? api<VehicleDto>(`/vehicles/${vehicle.id}`, { method: 'PATCH', body: values })
        : api<VehicleDto>('/vehicles', { method: 'POST', body: values }),
    onSuccess: (v) => {
      refresh();
      toast.success(
        vehicle
          ? t('logistics.vehicles.saved', { registration: v.registration })
          : t('logistics.vehicles.created', { registration: v.registration }),
      );
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  const remove = useMutation({
    mutationFn: () => api(`/vehicles/${vehicle!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast.success(t('logistics.vehicles.deleted', { registration: vehicle!.registration }));
      onClose();
    },
    onError: (err) => showApiError(err),
  });

  const askDelete = () =>
    confirm({
      title: t('logistics.vehicles.deleteTitle', { registration: vehicle!.registration }),
      description: t('logistics.vehicles.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: () => remove.mutateAsync(),
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {vehicle ? t('logistics.vehicles.edit') : t('logistics.vehicles.add')}
        </DialogTitle>
        <DialogDescription>{t('logistics.vehicles.formDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="vehicle-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('logistics.vehicles.fields.registration')}
            htmlFor="vehicle-registration"
            error={errors.registration?.message}
            hint={t('logistics.vehicles.registrationHint')}
            required
          >
            <Input
              className="font-mono uppercase"
              autoComplete="off"
              {...form.register('registration')}
            />
          </Field>
          <Field
            label={t('logistics.vehicles.fields.capacity')}
            htmlFor="vehicle-capacity"
            error={errors.capacityKg?.message}
          >
            <Input
              inputMode="decimal"
              placeholder="1200"
              {...form.register('capacityKg', { setValueAs: (v: string) => v?.trim() || null })}
            />
          </Field>
        </div>
        <Field
          label={t('logistics.vehicles.fields.description')}
          htmlFor="vehicle-description"
          error={errors.description?.message}
        >
          <Input
            placeholder={t('logistics.vehicles.descriptionPlaceholder')}
            {...form.register('description')}
          />
        </Field>
        <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <div>
            <Label htmlFor="vehicle-active">{t('logistics.vehicles.active')}</Label>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {t('logistics.vehicles.activeHint')}
            </p>
          </div>
          <Controller
            control={form.control}
            name="isActive"
            render={({ field }) => (
              <Switch
                id="vehicle-active"
                checked={Boolean(field.value)}
                onCheckedChange={field.onChange}
              />
            )}
          />
        </div>
      </form>
      <DialogFooter className="sm:justify-between">
        {vehicle && can('vehicles.delete') ? (
          <Button variant="ghost" className="text-destructive" onClick={askDelete}>
            <Trash2Icon /> {t('common.delete')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="vehicle-form" loading={save.isPending}>
            {vehicle ? t('common.saveChanges') : t('logistics.vehicles.add')}
          </Button>
        </div>
      </DialogFooter>
      {dialog}
    </>
  );
}
