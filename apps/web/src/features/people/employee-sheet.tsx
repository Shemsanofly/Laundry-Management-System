import { zodResolver } from '@hookform/resolvers/zod';
import { EMPLOYEE_STATUSES, employeeInputSchema, type EmployeeDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { adminKeys, useBranches } from '@/features/admin-queries';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated, UserDto } from '@/lib/types';
import { ConflictAlert } from './people-bits';
import { NONE, conflictText, peopleKeys, useDepartments } from './queries';

type FormValues = z.input<typeof employeeInputSchema>;
export const NEW_EMPLOYEE = 'new';

export function EmployeeSheet({
  target,
  onClose,
}: {
  /** An employee id, NEW_EMPLOYEE, or null when closed. */
  target: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const isNew = target === NEW_EMPLOYEE;
  const query = useQuery({
    queryKey: [...peopleKeys.employees, 'detail', target],
    queryFn: ({ signal }) => api<EmployeeDto>(`/employees/${target}`, { signal }),
    enabled: Boolean(target) && !isNew,
  });
  const employee = isNew ? undefined : query.data;
  const ready = isNew || Boolean(employee);
  return (
    <Sheet open={Boolean(target)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-lg">
        {ready ? (
          <EmployeeForm
            key={`${target}-${employee?.version ?? 0}`}
            employee={employee}
            onClose={onClose}
          />
        ) : (
          <>
            <SheetTitle className="sr-only">{t('people.employees.title')}</SheetTitle>
            {query.isError ? (
              <SheetBody>
                <p role="alert" className="text-destructive text-sm">
                  {query.error instanceof Error ? query.error.message : t('errors.loadFailed')}
                </p>
              </SheetBody>
            ) : (
              <SheetBody>
                <p className="text-muted-foreground text-sm" aria-live="polite">
                  {t('common.loading')}
                </p>
              </SheetBody>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function EmployeeForm({ employee, onClose }: { employee?: EmployeeDto; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can, session } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = employee
    ? can('employees.edit')
    : can('employees.create') && can('employees.edit');
  const canSeeUsers = can('users.view');
  const branches = useBranches();
  const departments = useDepartments(true);
  const users = useQuery({
    queryKey: [...adminKeys.users, 'employee-link'],
    queryFn: ({ signal }) =>
      api<Paginated<UserDto>>('/users', {
        signal,
        query: { status: 'ACTIVE', page: 1, pageSize: 100, sortBy: 'name', sortOrder: 'asc' },
      }).then((r) => r.data),
    enabled: canSeeUsers && editable,
  });
  const [conflict, setConflict] = React.useState<string | null>(null);

  const user = session?.user;
  const branchOptions = (branches.data ?? []).filter(
    (b) =>
      (b.isActive || b.id === employee?.branch.id) &&
      (!user || user.allBranches || user.branchIds.includes(b.id)),
  );

  const form = useForm<FormValues>({
    resolver: zodResolver(employeeInputSchema),
    defaultValues: {
      employeeNumber: employee?.employeeNumber ?? '',
      name: employee?.name ?? '',
      jobTitle: employee?.jobTitle ?? '',
      phone: employee?.phone ?? null,
      email: employee?.email ?? null,
      branchId: employee?.branch.id ?? (branchOptions.length === 1 ? branchOptions[0]!.id : ''),
      departmentId: employee?.department?.id ?? null,
      userId: employee?.user?.id ?? null,
      hireDate: employee?.hireDate ?? null,
      status: employee?.status ?? 'ACTIVE',
      hourlyCost: employee?.hourlyCost ?? null,
      notes: employee?.notes ?? '',
    },
  });
  const { errors } = form.formState;

  // Pre-select the only branch once branches load (new employees).
  React.useEffect(() => {
    if (!employee && !form.getValues('branchId') && branchOptions.length === 1)
      form.setValue('branchId', branchOptions[0]!.id);
  }, [employee, branchOptions, form]);

  const refresh = () => void qc.invalidateQueries({ queryKey: peopleKeys.all });

  const save = useMutation({
    mutationFn: (values: FormValues) => {
      const body: Record<string, unknown> = { ...values };
      if (!canSeeUsers) delete body.userId;
      if (employee) {
        if (!values.employeeNumber) delete body.employeeNumber;
        return api<EmployeeDto>(`/employees/${employee.id}`, {
          method: 'PATCH',
          body: { ...body, version: employee.version },
        });
      }
      return api<EmployeeDto>('/employees', { method: 'POST', body });
    },
    onSuccess: (e) => {
      refresh();
      toast.success(
        employee
          ? t('people.employees.saved', { name: e.name })
          : t('people.employees.created', { name: e.name, number: e.employeeNumber }),
      );
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        setConflict(t('people.errors.VERSION_CONFLICT'));
        void qc.invalidateQueries({ queryKey: [...peopleKeys.employees, 'detail', employee?.id] });
        return;
      }
      if (err instanceof ApiError && err.details.length) return showApiError(err, form);
      const text = conflictText(err, t, f.dateTime);
      if (text) setConflict(text);
      else showApiError(err, form);
    },
  });

  const remove = () =>
    employee &&
    confirm({
      title: t('people.employees.deleteTitle', { name: employee.name }),
      description: t('people.employees.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/employees/${employee.id}`, { method: 'DELETE' });
          refresh();
          toast.success(t('people.employees.deleted', { name: employee.name }));
          onClose();
        } catch (err) {
          const text = conflictText(err, t, f.dateTime);
          if (text) toast.error(text);
          else showApiError(err);
          throw err;
        }
      },
    });

  const nullable = { setValueAs: (v: string | null) => (v == null || v.trim() === '' ? null : v) };

  return (
    <>
      <SheetHeader>
        <SheetTitle>{employee ? employee.name : t('people.employees.add')}</SheetTitle>
        <SheetDescription>
          {employee
            ? t('people.employees.editDescription', { number: employee.employeeNumber })
            : t('people.employees.addDescription')}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <form
          id="employee-form"
          noValidate
          onSubmit={form.handleSubmit((v) => {
            setConflict(null);
            save.mutate(v);
          })}
        >
          <fieldset disabled={!editable} className="grid gap-4">
            <ConflictAlert message={conflict} />
            <div className="grid grid-cols-[9rem_1fr] gap-3">
              <Field
                label={t('people.fields.employeeNumber')}
                htmlFor="emp-number"
                error={errors.employeeNumber?.message}
                hint={employee ? undefined : t('people.employees.numberHint')}
              >
                <Input
                  className="font-mono uppercase"
                  autoComplete="off"
                  {...form.register('employeeNumber')}
                />
              </Field>
              <Field
                label={t('people.fields.name')}
                htmlFor="emp-name"
                error={errors.name?.message}
                required
              >
                <Input autoComplete="off" {...form.register('name')} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('people.fields.branch')}
                htmlFor="emp-branch"
                error={errors.branchId?.message}
                required
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="branchId"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={!editable}
                      >
                        <SelectTrigger {...control}>
                          <SelectValue placeholder={t('people.chooseBranch')} />
                        </SelectTrigger>
                        <SelectContent>
                          {branchOptions.map((b) => (
                            <SelectItem key={b.id} value={b.id}>
                              {b.name}
                            </SelectItem>
                          ))}
                          {!branchOptions.length && employee && (
                            <SelectItem value={employee.branch.id}>
                              {employee.branch.name}
                            </SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
              <Field
                label={t('people.fields.department')}
                htmlFor="emp-dept"
                error={errors.departmentId?.message}
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="departmentId"
                    render={({ field }) => (
                      <Select
                        value={field.value ?? NONE}
                        onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                        disabled={!editable}
                      >
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>{t('people.noDepartment')}</SelectItem>
                          {(departments.data ?? [])
                            .filter((d) => d.isActive || d.id === field.value)
                            .map((d) => (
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
                label={t('people.fields.jobTitle')}
                htmlFor="emp-title"
                error={errors.jobTitle?.message}
              >
                <Input {...form.register('jobTitle')} />
              </Field>
              <Field
                label={t('people.fields.hireDate')}
                htmlFor="emp-hired"
                error={errors.hireDate?.message}
              >
                <Input type="date" {...form.register('hireDate', nullable)} />
              </Field>
              <Field
                label={t('people.fields.phone')}
                htmlFor="emp-phone"
                error={errors.phone?.message}
              >
                <Input type="tel" placeholder="+255…" {...form.register('phone', nullable)} />
              </Field>
              <Field
                label={t('people.fields.email')}
                htmlFor="emp-email"
                error={errors.email?.message}
              >
                <Input type="email" {...form.register('email', nullable)} />
              </Field>
              <Field
                label={t('people.fields.status')}
                htmlFor="emp-status"
                error={errors.status?.message}
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="status"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={!editable}
                      >
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {EMPLOYEE_STATUSES.map((s) => (
                            <SelectItem key={s} value={s}>
                              {t(`people.employeeStatus.${s}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
              {can('employees.edit') && (
                <Field
                  label={t('people.fields.hourlyCost')}
                  htmlFor="emp-cost"
                  error={errors.hourlyCost?.message}
                  hint={t('people.employees.hourlyCostHint')}
                >
                  <Input
                    inputMode="decimal"
                    placeholder="—"
                    {...form.register('hourlyCost', nullable)}
                  />
                </Field>
              )}
            </div>
            {canSeeUsers ? (
              <Field
                label={t('people.fields.login')}
                htmlFor="emp-user"
                error={errors.userId?.message}
                hint={t('people.employees.loginHint')}
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="userId"
                    render={({ field }) => {
                      const options = users.data ?? [];
                      const linked = employee?.user;
                      return (
                        <Select
                          value={field.value ?? NONE}
                          onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                          disabled={!editable}
                        >
                          <SelectTrigger {...control}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="max-h-72">
                            <SelectItem value={NONE}>{t('people.noLogin')}</SelectItem>
                            {linked && !options.some((u) => u.id === linked.id) && (
                              <SelectItem value={linked.id}>
                                {linked.name}
                                <span className="text-muted-foreground ml-1.5 text-xs">
                                  {linked.email}
                                </span>
                              </SelectItem>
                            )}
                            {options.map((u) => (
                              <SelectItem key={u.id} value={u.id}>
                                {u.name}
                                <span className="text-muted-foreground ml-1.5 text-xs">
                                  {u.email}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      );
                    }}
                  />
                )}
              </Field>
            ) : (
              employee?.user && (
                <p className="text-muted-foreground text-sm">
                  {t('people.employees.linkedTo', { name: employee.user.name })}
                </p>
              )
            )}
            <Field
              label={t('people.fields.notes')}
              htmlFor="emp-notes"
              error={errors.notes?.message}
            >
              <Textarea rows={3} {...form.register('notes')} />
            </Field>
          </fieldset>
        </form>
      </SheetBody>
      <SheetFooter>
        {employee && can('employees.delete') && (
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive mr-auto"
            onClick={remove}
          >
            <Trash2Icon /> {t('common.delete')}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          {editable ? t('common.cancel') : t('people.close')}
        </Button>
        {editable && (
          <Button type="submit" form="employee-form" loading={save.isPending}>
            {employee ? t('common.saveChanges') : t('people.employees.add')}
          </Button>
        )}
      </SheetFooter>
      {dialog}
    </>
  );
}
