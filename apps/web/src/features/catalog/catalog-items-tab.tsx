/** Services and linen categories: the two lists that make up the laundry catalog. */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  PRICING_UNITS,
  linenCategoryInputSchema,
  serviceInputSchema,
  type LinenCategoryDto,
  type LinenCategoryInput,
  type ServiceDto,
  type ServiceInput,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PencilIcon, PlusIcon, ShirtIcon, Trash2Icon, WashingMachineIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { ToggleRow } from '@/features/customers/form-bits';
import { emptyToNull } from '@/features/customers/form-utils';
import { opsKeys, useLinenCategories, useServices } from '@/features/ops/queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';

function RowActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-end gap-1">
      {onEdit && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('catalog.editNamed', { name })}
          onClick={onEdit}
        >
          <PencilIcon />
        </Button>
      )}
      {onDelete && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('catalog.deleteNamed', { name })}
          onClick={onDelete}
        >
          <Trash2Icon />
        </Button>
      )}
    </div>
  );
}

function useDelete(path: string, invalidate: readonly string[]) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const ask = (id: string, name: string) =>
    confirm({
      title: t('catalog.deleteTitle', { name }),
      description: t('catalog.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`${path}/${id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: invalidate });
          toast.success(t('catalog.deleted', { name }));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });
  return { ask, dialog };
}

const activeBadge = (active: boolean, t: (k: string) => string) =>
  active ? (
    <Badge variant="success">{t('catalog.active')}</Badge>
  ) : (
    <Badge variant="secondary">{t('catalog.inactive')}</Badge>
  );

// ── Services ───────────────────────────────────────────────────────────────

export function ServicesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const services = useServices(true);
  const [editing, setEditing] = React.useState<ServiceDto | 'new' | null>(null);
  const del = useDelete('/services', opsKeys.services);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('catalog.services.description')}</p>
        {can('pricing.create') && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <PlusIcon /> {t('catalog.services.add')}
          </Button>
        )}
      </div>
      {services.isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : services.isError ? (
        <ErrorState
          error={services.error}
          onRetry={() => void services.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : services.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={WashingMachineIcon}
            title={t('catalog.services.empty')}
            description={t('catalog.services.emptyDescription')}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('catalog.fields.code')}</TableHead>
                <TableHead>{t('catalog.fields.name')}</TableHead>
                <TableHead className="hidden md:table-cell">
                  {t('catalog.fields.description')}
                </TableHead>
                <TableHead>{t('catalog.fields.status')}</TableHead>
                <TableHead>
                  <span className="sr-only">{t('common.moreActions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {services.data.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-mono text-xs">{s.code}</TableCell>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-xs truncate md:table-cell">
                    {s.description ?? '—'}
                  </TableCell>
                  <TableCell>{activeBadge(s.isActive, t)}</TableCell>
                  <TableCell>
                    <RowActions
                      name={s.name}
                      onEdit={can('pricing.edit') ? () => setEditing(s) : undefined}
                      onDelete={can('pricing.delete') ? () => del.ask(s.id, s.name) : undefined}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <ServiceDialog service={editing} onClose={() => setEditing(null)} />
      {del.dialog}
    </>
  );
}

const emptyService: ServiceInput = {
  code: '',
  name: '',
  description: '',
  isActive: true,
  sortOrder: 0,
};

function ServiceDialog({
  service,
  onClose,
}: {
  service: ServiceDto | 'new' | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<ServiceInput>({
    resolver: zodResolver(serviceInputSchema),
    defaultValues: emptyService,
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (!service) return;
    form.reset(
      service === 'new'
        ? emptyService
        : {
            code: service.code,
            name: service.name,
            description: service.description ?? '',
            isActive: service.isActive,
            sortOrder: service.sortOrder,
          },
    );
  }, [service, form]);

  const save = useMutation({
    mutationFn: (values: ServiceInput) =>
      service && service !== 'new'
        ? api<ServiceDto>(`/services/${service.id}`, { method: 'PATCH', body: values })
        : api<ServiceDto>('/services', { method: 'POST', body: values }),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: opsKeys.services });
      toast.success(t('catalog.saved', { name: saved.name }));
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CODE_TAKEN')
        form.setError('code', { message: err.message });
      else showApiError(err, form);
    },
  });

  return (
    <Dialog open={Boolean(service)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {service === 'new' ? t('catalog.services.add') : t('catalog.services.edit')}
          </DialogTitle>
          <DialogDescription>{t('catalog.services.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="service-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('catalog.fields.code')}
            htmlFor="svc-code"
            error={errors.code?.message}
            required
          >
            <Input className="uppercase" autoComplete="off" {...form.register('code')} />
          </Field>
          <Field
            label={t('catalog.fields.name')}
            htmlFor="svc-name"
            error={errors.name?.message}
            required
          >
            <Input {...form.register('name')} />
          </Field>
          <Field
            label={t('catalog.fields.description')}
            htmlFor="svc-desc"
            error={errors.description?.message}
            className="sm:col-span-2"
          >
            <Input {...form.register('description')} />
          </Field>
          <Field
            label={t('catalog.fields.sortOrder')}
            htmlFor="svc-sort"
            error={errors.sortOrder?.message}
            hint={t('catalog.sortOrderHint')}
          >
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              {...form.register('sortOrder', { valueAsNumber: true })}
            />
          </Field>
          <ToggleRow
            control={form.control}
            name="isActive"
            label={t('catalog.fields.isActive')}
            hint={t('catalog.isActiveHint')}
            className="sm:col-span-2"
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="service-form" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Linen categories ───────────────────────────────────────────────────────

export function LinenCategoriesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const categories = useLinenCategories(true);
  const [editing, setEditing] = React.useState<LinenCategoryDto | 'new' | null>(null);
  const del = useDelete('/linen-categories', opsKeys.categories);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('catalog.categories.description')}</p>
        {can('pricing.create') && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <PlusIcon /> {t('catalog.categories.add')}
          </Button>
        )}
      </div>
      {categories.isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : categories.isError ? (
        <ErrorState
          error={categories.error}
          onRetry={() => void categories.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : categories.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={ShirtIcon}
            title={t('catalog.categories.empty')}
            description={t('catalog.categories.emptyDescription')}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('catalog.fields.code')}</TableHead>
                <TableHead>{t('catalog.fields.name')}</TableHead>
                <TableHead>{t('catalog.fields.defaultUnit')}</TableHead>
                <TableHead className="text-right">{t('catalog.fields.standardWeightKg')}</TableHead>
                <TableHead>{t('catalog.fields.status')}</TableHead>
                <TableHead>
                  <span className="sr-only">{t('common.moreActions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.data.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-mono text-xs">{c.code}</TableCell>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {t(`pricingUnit.${c.defaultUnit}`)}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {c.standardWeightKg
                      ? t('catalog.kg', { value: Number(c.standardWeightKg) })
                      : '—'}
                  </TableCell>
                  <TableCell>{activeBadge(c.isActive, t)}</TableCell>
                  <TableCell>
                    <RowActions
                      name={c.name}
                      onEdit={can('pricing.edit') ? () => setEditing(c) : undefined}
                      onDelete={can('pricing.delete') ? () => del.ask(c.id, c.name) : undefined}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <CategoryDialog category={editing} onClose={() => setEditing(null)} />
      {del.dialog}
    </>
  );
}

const emptyCategory: LinenCategoryInput = {
  code: '',
  name: '',
  defaultUnit: 'PIECE',
  standardWeightKg: null,
  isActive: true,
  sortOrder: 0,
};

function CategoryDialog({
  category,
  onClose,
}: {
  category: LinenCategoryDto | 'new' | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<LinenCategoryInput>({
    resolver: zodResolver(linenCategoryInputSchema),
    defaultValues: emptyCategory,
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (!category) return;
    form.reset(
      category === 'new'
        ? emptyCategory
        : {
            code: category.code,
            name: category.name,
            defaultUnit: category.defaultUnit,
            standardWeightKg: category.standardWeightKg,
            isActive: category.isActive,
            sortOrder: category.sortOrder,
          },
    );
  }, [category, form]);

  const save = useMutation({
    mutationFn: (values: LinenCategoryInput) =>
      category && category !== 'new'
        ? api<LinenCategoryDto>(`/linen-categories/${category.id}`, {
            method: 'PATCH',
            body: values,
          })
        : api<LinenCategoryDto>('/linen-categories', { method: 'POST', body: values }),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: opsKeys.categories });
      toast.success(t('catalog.saved', { name: saved.name }));
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CODE_TAKEN')
        form.setError('code', { message: err.message });
      else showApiError(err, form);
    },
  });

  return (
    <Dialog open={Boolean(category)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {category === 'new' ? t('catalog.categories.add') : t('catalog.categories.edit')}
          </DialogTitle>
          <DialogDescription>{t('catalog.categories.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="category-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('catalog.fields.code')}
            htmlFor="cat-code"
            error={errors.code?.message}
            required
          >
            <Input className="uppercase" autoComplete="off" {...form.register('code')} />
          </Field>
          <Field
            label={t('catalog.fields.name')}
            htmlFor="cat-name"
            error={errors.name?.message}
            required
          >
            <Input {...form.register('name')} />
          </Field>
          <Field
            label={t('catalog.fields.defaultUnit')}
            htmlFor="cat-unit"
            error={errors.defaultUnit?.message}
          >
            {(control) => (
              <Controller
                control={form.control}
                name="defaultUnit"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRICING_UNITS.map((u) => (
                        <SelectItem key={u} value={u}>
                          {t(`pricingUnit.${u}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field
            label={t('catalog.fields.standardWeightKg')}
            htmlFor="cat-weight"
            error={errors.standardWeightKg?.message}
            hint={t('catalog.standardWeightHint')}
          >
            <Input
              inputMode="decimal"
              {...form.register('standardWeightKg', { setValueAs: emptyToNull })}
            />
          </Field>
          <Field
            label={t('catalog.fields.sortOrder')}
            htmlFor="cat-sort"
            error={errors.sortOrder?.message}
            hint={t('catalog.sortOrderHint')}
          >
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              {...form.register('sortOrder', { valueAsNumber: true })}
            />
          </Field>
          <ToggleRow
            control={form.control}
            name="isActive"
            label={t('catalog.fields.isActive')}
            hint={t('catalog.isActiveHint')}
            className="sm:col-span-2"
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="category-form" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
