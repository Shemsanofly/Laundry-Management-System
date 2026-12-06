import { zodResolver } from '@hookform/resolvers/zod';
import { supplierInputSchema, type SupplierDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ContactIcon, PlusIcon, SearchIcon, Trash2Icon } from 'lucide-react';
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
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { invKeys } from './queries';

type FormValues = z.input<typeof supplierInputSchema>;
const NEW = 'new';

export function SuppliersPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [includeInactive, setIncludeInactive] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [editing, setEditing] = React.useState<SupplierDto | typeof NEW | null>(null);
  React.useEffect(() => setPage(1), [debounced, includeInactive]);

  const filters = {
    search: debounced || undefined,
    includeInactive: includeInactive ? 'true' : undefined,
  };
  const query = useQuery({
    queryKey: [...invKeys.suppliers, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<SupplierDto>>('/suppliers', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<SupplierDto, unknown>[]>(
    () => [
      {
        id: 'code',
        header: t('suppliers.fields.code'),
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span>,
      },
      {
        id: 'name',
        header: t('suppliers.fields.name'),
        cell: ({ row: { original: s } }) => (
          <div className="flex items-center gap-2">
            <span className="font-medium">{s.name}</span>
            {!s.isActive && <Badge variant="secondary">{t('suppliers.inactive')}</Badge>}
          </div>
        ),
      },
      {
        id: 'contact',
        header: t('suppliers.fields.contact'),
        cell: ({ row: { original: s } }) => (
          <div className="text-muted-foreground min-w-0 text-xs">
            {s.contactName && <div className="text-foreground text-sm">{s.contactName}</div>}
            {[s.phone, s.email].filter(Boolean).join(' · ') || (!s.contactName && '—')}
          </div>
        ),
      },
      {
        id: 'terms',
        header: t('suppliers.fields.paymentTerms'),
        cell: ({ row }) => (
          <span className="tabular">
            {t('suppliers.termsDays', { count: row.original.paymentTermsDays })}
          </span>
        ),
      },
      {
        id: 'orders',
        header: () => <div className="text-right">{t('suppliers.fields.orders')}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right">{row.original.purchaseOrderCount}</div>
        ),
      },
    ],
    [t],
  );

  return (
    <>
      <PageHeader
        title={t('suppliers.title')}
        description={t('suppliers.description')}
        actions={
          can('suppliers.create') && (
            <Button onClick={() => setEditing(NEW)}>
              <PlusIcon /> {t('suppliers.add')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="grid gap-1.5 sm:w-72">
          <Label htmlFor="sup-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="sup-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('suppliers.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch
            id="sup-inactive"
            checked={includeInactive}
            onCheckedChange={setIncludeInactive}
          />
          <Label htmlFor="sup-inactive">{t('suppliers.showInactive')}</Label>
        </div>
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
          data={query.data?.data}
          getRowId={(s) => s.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={setEditing}
          empty={
            <EmptyState
              icon={ContactIcon}
              title={debounced ? t('suppliers.noMatches') : t('suppliers.empty')}
              description={
                debounced ? t('common.tryDifferentFilters') : t('suppliers.emptyDescription')
              }
            />
          }
        />
      )}
      <SupplierDialog supplier={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function SupplierDialog({
  supplier,
  onClose,
}: {
  supplier: SupplierDto | typeof NEW | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(supplier)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        {supplier && (
          <SupplierForm
            key={supplier === NEW ? NEW : supplier.id}
            supplier={supplier === NEW ? null : supplier}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SupplierForm({
  supplier,
  onClose,
}: {
  supplier: SupplierDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = supplier ? can('suppliers.edit') : can('suppliers.create');
  const form = useForm<FormValues>({
    resolver: zodResolver(supplierInputSchema),
    defaultValues: {
      code: supplier?.code ?? '',
      name: supplier?.name ?? '',
      contactName: supplier?.contactName ?? '',
      email: supplier?.email ?? null,
      phone: supplier?.phone ?? null,
      address: supplier?.address ?? '',
      tin: supplier?.tin ?? '',
      paymentTermsDays: supplier?.paymentTermsDays ?? 30,
      notes: supplier?.notes ?? '',
      isActive: supplier?.isActive ?? true,
    },
  });
  const { errors } = form.formState;
  const refresh = () => void qc.invalidateQueries({ queryKey: invKeys.suppliers });

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      supplier
        ? api<SupplierDto>(`/suppliers/${supplier.id}`, { method: 'PATCH', body: values })
        : api<SupplierDto>('/suppliers', { method: 'POST', body: values }),
    onSuccess: (s) => {
      refresh();
      toast.success(
        supplier
          ? t('suppliers.saved', { name: s.name })
          : t('suppliers.created', { name: s.name }),
      );
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CODE_TAKEN')
        form.setError('code', { message: t('suppliers.codeTaken') });
      else showApiError(err, form);
    },
  });

  const remove = useMutation({
    mutationFn: () => api(`/suppliers/${supplier!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast.success(t('suppliers.deleted', { name: supplier!.name }));
      onClose();
    },
  });

  const askDelete = () =>
    confirm({
      title: t('suppliers.deleteTitle', { name: supplier!.name }),
      description: t('suppliers.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: () =>
        remove.mutateAsync().catch((err: unknown) => {
          showApiError(err);
          throw err;
        }),
    });

  const nullIfBlank = (v: string | null) => (v == null || v.trim() === '' ? null : v.trim());

  return (
    <>
      <DialogHeader>
        <DialogTitle>{supplier ? supplier.name : t('suppliers.add')}</DialogTitle>
        <DialogDescription>{t('suppliers.formDescription')}</DialogDescription>
      </DialogHeader>
      <form id="supplier-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <fieldset disabled={!editable} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
            <Field
              label={t('suppliers.fields.code')}
              htmlFor="sup-code"
              error={errors.code?.message}
              required
            >
              <Input
                className="font-mono uppercase"
                autoComplete="off"
                {...form.register('code')}
              />
            </Field>
            <Field
              label={t('suppliers.fields.name')}
              htmlFor="sup-name"
              error={errors.name?.message}
              required
            >
              <Input {...form.register('name')} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('suppliers.fields.contactName')}
              htmlFor="sup-contact"
              error={errors.contactName?.message}
            >
              <Input {...form.register('contactName')} />
            </Field>
            <Field
              label={t('suppliers.fields.phone')}
              htmlFor="sup-phone"
              error={errors.phone?.message}
            >
              <Input type="tel" {...form.register('phone', { setValueAs: nullIfBlank })} />
            </Field>
            <Field
              label={t('suppliers.fields.email')}
              htmlFor="sup-email"
              error={errors.email?.message}
            >
              <Input type="email" {...form.register('email', { setValueAs: nullIfBlank })} />
            </Field>
            <Field label={t('suppliers.fields.tin')} htmlFor="sup-tin" error={errors.tin?.message}>
              <Input {...form.register('tin')} />
            </Field>
          </div>
          <Field
            label={t('suppliers.fields.address')}
            htmlFor="sup-address"
            error={errors.address?.message}
          >
            <Input {...form.register('address')} />
          </Field>
          <Field
            label={t('suppliers.fields.paymentTermsDays')}
            htmlFor="sup-terms"
            error={errors.paymentTermsDays?.message}
            className="max-w-48"
          >
            <Input
              type="number"
              min={0}
              max={365}
              {...form.register('paymentTermsDays', { valueAsNumber: true })}
            />
          </Field>
          <Field
            label={t('suppliers.fields.notes')}
            htmlFor="sup-notes"
            error={errors.notes?.message}
          >
            <Textarea rows={2} {...form.register('notes')} />
          </Field>
          <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div>
              <Label htmlFor="sup-active">{t('suppliers.active')}</Label>
              <p className="text-muted-foreground mt-0.5 text-xs">{t('suppliers.activeHint')}</p>
            </div>
            <Controller
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <Switch
                  id="sup-active"
                  checked={Boolean(field.value)}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </div>
        </fieldset>
      </form>
      <DialogFooter className="sm:justify-between">
        {supplier && can('suppliers.delete') ? (
          <Button variant="ghost" className="text-destructive" onClick={askDelete}>
            <Trash2Icon /> {t('common.delete')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {editable ? t('common.cancel') : t('inventory.close')}
          </Button>
          {editable && (
            <Button type="submit" form="supplier-form" loading={save.isPending}>
              {supplier ? t('common.saveChanges') : t('suppliers.add')}
            </Button>
          )}
        </div>
      </DialogFooter>
      {dialog}
    </>
  );
}
