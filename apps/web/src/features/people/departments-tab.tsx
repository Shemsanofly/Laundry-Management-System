import { zodResolver } from '@hookform/resolvers/zod';
import { departmentInputSchema, type DepartmentDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { NetworkIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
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
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { conflictText, peopleKeys, useDepartments } from './queries';

type FormValues = z.input<typeof departmentInputSchema>;
const NEW = 'new';

export function DepartmentsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const departments = useDepartments(true);
  const [editing, setEditing] = React.useState<DepartmentDto | typeof NEW | null>(null);

  const columns = React.useMemo<ColumnDef<DepartmentDto, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('people.fields.name'),
        cell: ({ row: { original: d } }) => (
          <div className="min-w-0">
            <div className="font-medium">{d.name}</div>
            {d.description && (
              <div className="text-muted-foreground truncate text-xs">{d.description}</div>
            )}
          </div>
        ),
      },
      {
        id: 'code',
        header: t('people.fields.code'),
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span>,
      },
      {
        id: 'employees',
        header: t('people.departments.employees'),
        cell: ({ row }) => <span className="tabular">{f.number(row.original.employeeCount)}</span>,
      },
      {
        id: 'status',
        header: t('people.fields.status'),
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">{t('people.active')}</Badge>
          ) : (
            <Badge variant="secondary">{t('people.inactive')}</Badge>
          ),
      },
    ],
    [t, f],
  );

  return (
    <div className="grid gap-3">
      {can('employees.edit') && (
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setEditing(NEW)}>
            <PlusIcon /> {t('people.departments.add')}
          </Button>
        </div>
      )}
      {departments.isError ? (
        <ErrorState
          error={departments.error}
          onRetry={() => void departments.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={departments.data}
          loading={departments.isPending}
          getRowId={(d) => d.id}
          onRowClick={can('employees.edit') ? (d) => setEditing(d) : undefined}
          empty={
            <EmptyState
              icon={NetworkIcon}
              title={t('people.departments.empty')}
              description={t('people.departments.emptyDescription')}
            />
          }
        />
      )}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          {editing && (
            <DepartmentForm
              key={editing === NEW ? NEW : editing.id}
              department={editing === NEW ? null : editing}
              onClose={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DepartmentForm({
  department,
  onClose,
}: {
  department: DepartmentDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const form = useForm<FormValues>({
    resolver: zodResolver(departmentInputSchema),
    defaultValues: {
      code: department?.code ?? '',
      name: department?.name ?? '',
      description: department?.description ?? '',
      isActive: department?.isActive ?? true,
    },
  });
  const { errors } = form.formState;
  const refresh = () => void qc.invalidateQueries({ queryKey: peopleKeys.all });

  const save = useMutation({
    mutationFn: (values: FormValues) =>
      department
        ? api<DepartmentDto>(`/departments/${department.id}`, { method: 'PATCH', body: values })
        : api<DepartmentDto>('/departments', { method: 'POST', body: values }),
    onSuccess: (d) => {
      refresh();
      toast.success(
        department
          ? t('people.departments.saved', { name: d.name })
          : t('people.departments.created', { name: d.name }),
      );
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  const askDelete = () =>
    confirm({
      title: t('people.departments.deleteTitle', { name: department!.name }),
      description: t('people.departments.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/departments/${department!.id}`, { method: 'DELETE' });
          refresh();
          toast.success(t('people.departments.deleted', { name: department!.name }));
          onClose();
        } catch (err) {
          const text = conflictText(err, t, f.dateTime);
          if (text) toast.error(text);
          else showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {department ? t('people.departments.edit') : t('people.departments.add')}
        </DialogTitle>
        <DialogDescription>{t('people.departments.formDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="department-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field
            label={t('people.fields.code')}
            htmlFor="dept-code"
            error={errors.code?.message}
            required
          >
            <Input className="font-mono uppercase" autoComplete="off" {...form.register('code')} />
          </Field>
          <Field
            label={t('people.fields.name')}
            htmlFor="dept-name"
            error={errors.name?.message}
            required
          >
            <Input {...form.register('name')} />
          </Field>
        </div>
        <Field
          label={t('people.fields.description')}
          htmlFor="dept-description"
          error={errors.description?.message}
        >
          <Input {...form.register('description')} />
        </Field>
        <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <div>
            <Label htmlFor="dept-active">{t('people.active')}</Label>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {t('people.departments.activeHint')}
            </p>
          </div>
          <Controller
            control={form.control}
            name="isActive"
            render={({ field }) => (
              <Switch
                id="dept-active"
                checked={Boolean(field.value)}
                onCheckedChange={field.onChange}
              />
            )}
          />
        </div>
      </form>
      <DialogFooter className="sm:justify-between">
        {department ? (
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
          <Button type="submit" form="department-form" loading={save.isPending}>
            {department ? t('common.saveChanges') : t('people.departments.add')}
          </Button>
        </div>
      </DialogFooter>
      {dialog}
    </>
  );
}
