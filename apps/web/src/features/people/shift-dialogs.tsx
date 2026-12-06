import { zodResolver } from '@hookform/resolvers/zod';
import { MAX_SHIFT_HOURS, type EmployeeDto, type ShiftDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SearchIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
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
import { Label } from '@/components/ui/label';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { isoToWallTime, wallTimeToIso } from '@/features/orders/order-helpers';
import { useDayFormatters } from '@/features/reports/chart-theme';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ConflictAlert, EmployeeSelect, ShiftStatusBadge } from './people-bits';
import { conflictText, daysBetween, peopleKeys } from './queries';
import { localizeMessage } from '@/lib/messages';

const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export type ShiftDialogTarget =
  { mode: 'create'; employeeId?: string; day?: string } | { mode: 'edit'; shift: ShiftDto };

export function ShiftDialog({
  target,
  employees,
  onClose,
}: {
  target: ShiftDialogTarget | null;
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {target && (
          <ShiftForm
            key={
              target.mode === 'edit' ? target.shift.id : `new-${target.employeeId}-${target.day}`
            }
            target={target}
            employees={employees}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShiftForm({
  target,
  employees,
  onClose,
}: {
  target: ShiftDialogTarget;
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const { confirm, dialog } = useConfirm();
  const shift = target.mode === 'edit' ? target.shift : null;
  const editable = can('employees.edit') && (!shift || shift.editable);
  const [conflict, setConflict] = React.useState<string | null>(null);

  const schema = React.useMemo(
    () =>
      z
        .object({
          employeeId: z.string().min(1, t('people.shifts.chooseEmployeeError')),
          start: z.string().regex(WALL, t('people.invalidDateTime')),
          end: z.string().regex(WALL, t('people.invalidDateTime')),
          task: z.string().trim().max(80),
          notes: z.string().trim().max(255),
        })
        .refine((v) => v.end > v.start, {
          message: t('people.shifts.endAfterStart'),
          path: ['end'],
        }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const day = target.mode === 'create' ? target.day : undefined;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      employeeId: shift?.employee.id ?? (target.mode === 'create' ? (target.employeeId ?? '') : ''),
      start: shift ? isoToWallTime(shift.startsAt, tz) : day ? `${day}T08:00` : '',
      end: shift ? isoToWallTime(shift.endsAt, tz) : day ? `${day}T16:00` : '',
      task: shift?.task ?? '',
      notes: shift?.notes ?? '',
    },
  });
  const { errors } = form.formState;
  const refresh = () => void qc.invalidateQueries({ queryKey: peopleKeys.all });
  const onError = (err: unknown) => {
    const text = conflictText(err, t, f.dateTime);
    if (text) setConflict(text);
    else showApiError(err, form, { startsAt: 'start', endsAt: 'end' });
  };

  const save = useMutation({
    mutationFn: (v: Values) => {
      const body = {
        startsAt: wallTimeToIso(v.start, tz),
        endsAt: wallTimeToIso(v.end, tz),
        task: v.task,
        notes: v.notes,
      };
      return shift
        ? api<ShiftDto>(`/shifts/${shift.id}`, { method: 'PATCH', body })
        : api<ShiftDto>('/shifts', { method: 'POST', body: { ...body, employeeId: v.employeeId } });
    },
    onSuccess: (s) => {
      refresh();
      toast.success(
        shift
          ? t('people.shifts.saved', { name: s.employee.name })
          : t('people.shifts.created', { name: s.employee.name }),
      );
      onClose();
    },
    onError,
  });

  const askDelete = () =>
    shift &&
    confirm({
      title: t('people.shifts.deleteTitle'),
      description: t('people.shifts.deleteDescription', {
        name: shift.employee.name,
        time: f.dateTime(shift.startsAt),
      }),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/shifts/${shift.id}`, { method: 'DELETE' });
          refresh();
          toast.success(t('people.shifts.deleted'));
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
          {shift
            ? t('people.shifts.editTitle', { name: shift.employee.name })
            : t('people.shifts.add')}
        </DialogTitle>
        <DialogDescription>
          {shift && !shift.editable
            ? t('people.shifts.lockedDescription')
            : t('people.shifts.formDescription', { hours: MAX_SHIFT_HOURS })}
        </DialogDescription>
      </DialogHeader>
      {shift && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <ShiftStatusBadge status={shift.status} lateMinutes={shift.lateMinutes} />
          <span className="text-muted-foreground">
            {t('people.shifts.hoursValue', { value: shift.hours })} · {shift.branch.name}
          </span>
        </div>
      )}
      <form
        id="shift-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setConflict(null);
          save.mutate(v);
        })}
      >
        <fieldset disabled={!editable} className="grid gap-4">
          <ConflictAlert message={conflict} />
          {!shift && (
            <Field
              label={t('people.fields.employee')}
              htmlFor="shift-employee"
              error={errors.employeeId?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="employeeId"
                  render={({ field }) => (
                    <EmployeeSelect
                      control={control}
                      employees={employees}
                      value={field.value}
                      onChange={field.onChange}
                    />
                  )}
                />
              )}
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('people.shifts.start')}
              htmlFor="shift-start"
              error={errors.start?.message}
              required
            >
              <Input type="datetime-local" {...form.register('start')} />
            </Field>
            <Field
              label={t('people.shifts.end')}
              htmlFor="shift-end"
              error={errors.end?.message}
              required
            >
              <Input type="datetime-local" {...form.register('end')} />
            </Field>
          </div>
          <Field
            label={t('people.fields.task')}
            htmlFor="shift-task"
            error={errors.task?.message}
            hint={t('people.shifts.taskHint')}
          >
            <Input maxLength={80} {...form.register('task')} />
          </Field>
          <Field
            label={t('people.fields.notes')}
            htmlFor="shift-notes"
            error={errors.notes?.message}
          >
            <Input maxLength={255} {...form.register('notes')} />
          </Field>
          <p className="text-muted-foreground text-xs">{t('people.timesInZone', { zone: tz })}</p>
        </fieldset>
      </form>
      <DialogFooter className="sm:justify-between">
        {shift && editable ? (
          <Button variant="ghost" className="text-destructive" onClick={askDelete}>
            <Trash2Icon /> {t('common.delete')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {editable ? t('common.cancel') : t('people.close')}
          </Button>
          {editable && (
            <Button type="submit" form="shift-form" loading={save.isPending}>
              {shift ? t('common.saveChanges') : t('people.shifts.add')}
            </Button>
          )}
        </div>
      </DialogFooter>
      {dialog}
    </>
  );
}

// ── Bulk scheduling ─────────────────────────────────────────────────────────

/** Weekday index (0 = Monday) of a yyyy-MM-dd date. */
const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

export function BulkShiftDialog({
  open,
  from,
  to,
  employees,
  onClose,
}: {
  open: boolean;
  /** Default period: the rest of the week on screen (from today when it is the current week). */
  from: string;
  to: string;
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        {open && <BulkShiftForm from={from} to={to} employees={employees} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function BulkShiftForm({
  from,
  to,
  employees,
  onClose,
}: {
  from: string;
  to: string;
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const qc = useQueryClient();
  const { tenant } = useSession();
  const [conflict, setConflict] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');

  const schema = React.useMemo(
    () =>
      z
        .object({
          employeeIds: z.array(z.string()).min(1, t('people.shifts.bulk.chooseEmployees')),
          from: z.iso.date(t('people.invalidDate')),
          to: z.iso.date(t('people.invalidDate')),
          weekdays: z.array(z.number()).min(1, t('people.shifts.bulk.chooseWeekdays')),
          startTime: z.string().regex(HHMM, t('people.invalidTime')),
          endTime: z.string().regex(HHMM, t('people.invalidTime')),
          task: z.string().trim().max(80),
          notes: z.string().trim().max(255),
        })
        .refine((v) => v.from <= v.to, { message: t('people.invalidPeriod'), path: ['to'] }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      employeeIds: [],
      from,
      to,
      weekdays: [0, 1, 2, 3, 4, 5],
      startTime: '08:00',
      endTime: '16:00',
      task: '',
      notes: '',
    },
  });
  const { errors } = form.formState;
  const [selected, pFrom, pTo, weekdays, startTime, endTime] = useWatch({
    control: form.control,
    name: ['employeeIds', 'from', 'to', 'weekdays', 'startTime', 'endTime'],
  });
  const dates =
    pFrom && pTo && pFrom <= pTo
      ? daysBetween(pFrom, pTo).filter((day) => weekdays.includes(weekdayOf(day)))
      : [];
  const tooMany = dates.length > 31;
  const overnight = HHMM.test(startTime) && HHMM.test(endTime) && endTime <= startTime;

  const weekdayLabels = React.useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.language === 'sw' ? 'sw-TZ' : 'en-GB', {
      weekday: 'short',
      timeZone: 'UTC',
    });
    // 2024-01-01 was a Monday.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
  }, [i18n.language]);

  const list = (employees ?? []).filter((e) => {
    const q = search.trim().toLowerCase();
    return !q || e.name.toLowerCase().includes(q) || e.employeeNumber.toLowerCase().includes(q);
  });

  const save = useMutation({
    mutationFn: (v: Values) =>
      api<{ data: ShiftDto[] }>('/shifts/bulk', {
        method: 'POST',
        body: {
          employeeIds: v.employeeIds,
          dates,
          startTime: v.startTime,
          endTime: v.endTime,
          task: v.task,
          notes: v.notes,
        },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: peopleKeys.all });
      toast.success(t('people.shifts.bulk.created', { count: r.data.length }));
      onClose();
    },
    onError: (err) => {
      const text = conflictText(err, t, f.dateTime);
      if (text) setConflict(text);
      else showApiError(err, form);
    },
  });

  const toggle = (list: string[] | number[], value: string | number, on: boolean) =>
    on
      ? [...(list as (string | number)[]), value]
      : (list as (string | number)[]).filter((x) => x !== value);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('people.shifts.bulk.title')}</DialogTitle>
        <DialogDescription>{t('people.shifts.bulk.description')}</DialogDescription>
      </DialogHeader>
      <form
        id="bulk-shift-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setConflict(null);
          if (tooMany || !dates.length) return;
          save.mutate(v);
        })}
      >
        <ConflictAlert message={conflict} />
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">
            {t('people.shifts.bulk.employees')}{' '}
            <span className="text-muted-foreground font-normal">
              {t('people.shifts.bulk.selectedCount', { count: selected.length })}
            </span>
          </legend>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('people.employees.searchPlaceholder')}
              aria-label={t('people.shifts.bulk.searchEmployees')}
              className="pl-8"
            />
          </div>
          <Controller
            control={form.control}
            name="employeeIds"
            render={({ field }) => (
              <ul className="max-h-48 divide-y overflow-y-auto rounded-lg border">
                {list.map((e) => {
                  const id = `bulk-emp-${e.id}`;
                  return (
                    <li key={e.id} className="flex items-center gap-2.5 px-3 py-2">
                      <Checkbox
                        id={id}
                        checked={field.value.includes(e.id)}
                        onCheckedChange={(c) =>
                          field.onChange(toggle(field.value, e.id, c === true) as string[])
                        }
                      />
                      <Label htmlFor={id} className="flex-1 font-normal">
                        {e.name}
                        <span className="text-muted-foreground ml-1.5 text-xs">
                          {e.employeeNumber} · {e.branch.code}
                        </span>
                      </Label>
                    </li>
                  );
                })}
                {!list.length && (
                  <li className="text-muted-foreground px-3 py-2 text-sm">
                    {t('people.noActiveEmployees')}
                  </li>
                )}
              </ul>
            )}
          />
          {errors.employeeIds && (
            <p className="text-destructive text-xs" role="alert">
              {localizeMessage(errors.employeeIds.message)}
            </p>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('people.from')} htmlFor="bulk-from" error={errors.from?.message} required>
            <Input type="date" {...form.register('from')} />
          </Field>
          <Field label={t('people.to')} htmlFor="bulk-to" error={errors.to?.message} required>
            <Input type="date" {...form.register('to')} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('people.shifts.bulk.weekdays')}</legend>
          <Controller
            control={form.control}
            name="weekdays"
            render={({ field }) => (
              <div className="flex flex-wrap gap-1.5">
                {weekdayLabels.map((label, i) => {
                  const on = field.value.includes(i);
                  return (
                    <Button
                      key={label}
                      type="button"
                      size="sm"
                      variant={on ? 'secondary' : 'outline'}
                      aria-pressed={on}
                      onClick={() => field.onChange(toggle(field.value, i, !on) as number[])}
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
            )}
          />
          {errors.weekdays && (
            <p className="text-destructive mt-1 text-xs" role="alert">
              {localizeMessage(errors.weekdays.message)}
            </p>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('people.shifts.startTime')}
            htmlFor="bulk-start"
            error={errors.startTime?.message}
            required
          >
            <Input type="time" {...form.register('startTime')} />
          </Field>
          <Field
            label={t('people.shifts.endTime')}
            htmlFor="bulk-end"
            error={errors.endTime?.message}
            hint={overnight ? t('people.shifts.bulk.overnight') : undefined}
            required
          >
            <Input type="time" {...form.register('endTime')} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('people.fields.task')} htmlFor="bulk-task" error={errors.task?.message}>
            <Input maxLength={80} {...form.register('task')} />
          </Field>
          <Field
            label={t('people.fields.notes')}
            htmlFor="bulk-notes"
            error={errors.notes?.message}
          >
            <Input maxLength={255} {...form.register('notes')} />
          </Field>
        </div>
        <p
          className={
            tooMany || !dates.length ? 'text-destructive text-sm' : 'text-muted-foreground text-sm'
          }
          aria-live="polite"
        >
          {tooMany
            ? t('people.shifts.bulk.tooManyDays', { count: dates.length })
            : !dates.length
              ? t('people.shifts.bulk.noDays')
              : t('people.shifts.bulk.preview', {
                  count: selected.length * dates.length,
                  days: dates.length,
                  first: d.day(dates[0]!),
                  last: d.day(dates[dates.length - 1]!),
                })}
        </p>
        <p className="text-muted-foreground text-xs">
          {t('people.timesInZone', { zone: tenant.settings.timezone })}{' '}
          {t('people.shifts.bulk.allOrNothing')}
        </p>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          form="bulk-shift-form"
          loading={save.isPending}
          disabled={tooMany || !dates.length}
        >
          {t('people.shifts.bulk.submit')}
        </Button>
      </DialogFooter>
    </>
  );
}
