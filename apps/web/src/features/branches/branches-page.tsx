import { zodResolver } from '@hookform/resolvers/zod';
import { branchCreateSchema } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Building2Icon, MapPinIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { WriteAction } from '@/components/common/write-action';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys, useBranches } from '@/features/admin-queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { BranchDto } from '@/lib/types';

type FormValues = z.input<typeof branchCreateSchema>;
const NEW = 'new';

export function BranchesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const branches = useBranches();
  const [params, setParams] = useSearchParams();
  const open = params.get('branch');
  const setOpen = (id: string | null) =>
    setParams((p) => {
      if (id) p.set('branch', id);
      else p.delete('branch');
      return p;
    });

  const columns = React.useMemo<ColumnDef<BranchDto, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('branches.fields.name'),
        cell: ({ row: { original: b } }) => (
          <div className="flex items-center gap-3">
            <div className="bg-accent text-accent-foreground flex size-8 items-center justify-center rounded-md text-xs font-semibold">
              {b.code.slice(0, 3)}
            </div>
            <div>
              <div className="font-medium">{b.name}</div>
              <div className="text-muted-foreground text-xs">{b.code}</div>
            </div>
          </div>
        ),
      },
      {
        id: 'city',
        header: t('branches.fields.location'),
        cell: ({ row: { original: b } }) =>
          b.city || b.address ? (
            <span className="text-muted-foreground inline-flex items-center gap-1">
              <MapPinIcon className="size-3.5" /> {[b.address, b.city].filter(Boolean).join(', ')}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'phone',
        header: t('branches.fields.phone'),
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular">{row.original.phone ?? '—'}</span>
        ),
      },
      {
        id: 'users',
        header: t('branches.fields.users'),
        cell: ({ row }) => <span className="tabular">{row.original.userCount}</span>,
      },
      {
        id: 'status',
        header: t('branches.fields.status'),
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">{t('branches.active')}</Badge>
          ) : (
            <Badge variant="secondary">{t('branches.inactive')}</Badge>
          ),
      },
    ],
    [t],
  );

  return (
    <>
      <PageHeader
        title={t('branches.title')}
        description={t('branches.description')}
        actions={
          can('branches.create') && (
            <WriteAction>
              <Button onClick={() => setOpen(NEW)}>
                <PlusIcon /> {t('branches.add')}
              </Button>
            </WriteAction>
          )
        }
      />
      {branches.isError ? (
        <ErrorState
          error={branches.error}
          onRetry={() => void branches.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={branches.data}
          loading={branches.isPending}
          getRowId={(b) => b.id}
          onRowClick={(b) => setOpen(b.id)}
          empty={<EmptyState icon={Building2Icon} title={t('branches.empty')} />}
        />
      )}
      <BranchSheet
        id={open}
        branch={branches.data?.find((b) => b.id === open)}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

function BranchSheet({
  id,
  branch,
  onClose,
}: {
  id: string | null;
  branch: BranchDto | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const isNew = id === NEW;
  return (
    <Sheet open={Boolean(id) && (isNew || Boolean(branch))} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-md">
        {(isNew || branch) && (
          <BranchForm key={id} branch={isNew ? undefined : branch} onClose={onClose} />
        )}
        {!isNew && !branch && <SheetTitle className="sr-only">{t('branches.title')}</SheetTitle>}
      </SheetContent>
    </Sheet>
  );
}

function BranchForm({ branch, onClose }: { branch?: BranchDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = branch ? can('branches.edit') : can('branches.create');
  const form = useForm<FormValues>({
    resolver: zodResolver(branchCreateSchema),
    defaultValues: {
      code: branch?.code ?? '',
      name: branch?.name ?? '',
      address: branch?.address ?? '',
      city: branch?.city ?? '',
      phone: branch?.phone ?? null,
      email: branch?.email ?? null,
      isActive: branch?.isActive ?? true,
      dailyTargetKg: branch?.dailyTargetKg ?? null,
    },
  });
  const { errors } = form.formState;
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: adminKeys.branches });
    void qc.invalidateQueries({ queryKey: ['tenant'] });
  };

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      branch
        ? api<BranchDto>(`/branches/${branch.id}`, { method: 'PATCH', body: values })
        : api<BranchDto>('/branches', { method: 'POST', body: values }),
    onSuccess: (b) => {
      invalidate();
      toast.success(
        branch ? t('branches.saved', { name: b.name }) : t('branches.created', { name: b.name }),
      );
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'BRANCH_CODE_TAKEN')
        form.setError('code', { message: err.message });
      else showApiError(err, form);
    },
  });

  const remove = () =>
    branch &&
    confirm({
      title: t('branches.deleteTitle', { name: branch.name }),
      description: t('branches.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/branches/${branch.id}`, { method: 'DELETE' });
          invalidate();
          toast.success(t('branches.deleted', { name: branch.name }));
          onClose();
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <SheetHeader>
        <SheetTitle>{branch ? branch.name : t('branches.add')}</SheetTitle>
        <SheetDescription>
          {branch ? t('branches.editDescription') : t('branches.addDescription')}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <form id="branch-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          <fieldset disabled={!editable} className="grid gap-4">
            <div className="grid grid-cols-[7rem_1fr] gap-3">
              <Field
                label={t('branches.fields.code')}
                htmlFor="b-code"
                error={errors.code?.message}
                required
              >
                <Input className="uppercase" maxLength={12} {...form.register('code')} />
              </Field>
              <Field
                label={t('branches.fields.name')}
                htmlFor="b-name"
                error={errors.name?.message}
                required
              >
                <Input {...form.register('name')} />
              </Field>
            </div>
            <Field
              label={t('branches.fields.address')}
              htmlFor="b-address"
              error={errors.address?.message}
            >
              <Input {...form.register('address')} />
            </Field>
            <Field label={t('branches.fields.city')} htmlFor="b-city" error={errors.city?.message}>
              <Input {...form.register('city')} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('branches.fields.phone')}
                htmlFor="b-phone"
                error={errors.phone?.message}
              >
                <Input
                  type="tel"
                  {...form.register('phone', { setValueAs: (v: string | null) => v || null })}
                />
              </Field>
              <Field
                label={t('branches.fields.email')}
                htmlFor="b-email"
                error={errors.email?.message}
              >
                <Input
                  type="email"
                  {...form.register('email', { setValueAs: (v: string | null) => v || null })}
                />
              </Field>
            </div>
            <Field
              label={t('branches.fields.dailyTargetKg')}
              htmlFor="b-target"
              error={errors.dailyTargetKg?.message}
              hint={t('branches.dailyTargetHint')}
            >
              <Input
                inputMode="decimal"
                className="max-w-40"
                {...form.register('dailyTargetKg', {
                  setValueAs: (v: string | null) => (v == null || v.trim() === '' ? null : v),
                })}
              />
            </Field>
            <Controller
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-4 rounded-md border p-3">
                  <span>
                    <span className="block text-sm font-medium">{t('branches.fields.active')}</span>
                    <span className="text-muted-foreground block text-xs">
                      {t('branches.activeHint')}
                    </span>
                  </span>
                  <Switch checked={field.value ?? true} onCheckedChange={field.onChange} />
                </label>
              )}
            />
          </fieldset>
        </form>
      </SheetBody>
      <SheetFooter>
        {branch && can('branches.delete') && (
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive mr-auto"
            onClick={remove}
          >
            <Trash2Icon /> {t('common.delete')}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        {editable && (
          <Button type="submit" form="branch-form" loading={save.isPending}>
            {branch ? t('common.saveChanges') : t('branches.create')}
          </Button>
        )}
      </SheetFooter>
      {dialog}
    </>
  );
}
