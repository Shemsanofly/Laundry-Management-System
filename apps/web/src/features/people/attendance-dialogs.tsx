import { zodResolver } from '@hookform/resolvers/zod';
import { MAX_ATTENDANCE_HOURS, type AttendanceDto, type EmployeeDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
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
import { useSession } from '@/features/auth/auth-context';
import { isoToWallTime, wallTimeToIso } from '@/features/orders/order-helpers';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ConflictAlert, EmployeeSelect } from './people-bits';
import { conflictText, peopleKeys } from './queries';

const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export type AttendanceDialogState =
  | { kind: 'clock-in' }
  | { kind: 'manual' }
  | { kind: 'clock-out'; record: AttendanceDto }
  | { kind: 'correct'; record: AttendanceDto };

export function AttendanceDialog({
  state,
  employees,
  onClose,
}: {
  state: AttendanceDialogState | null;
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(state)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {state?.kind === 'clock-in' && <ClockInForm employees={employees} onClose={onClose} />}
        {state?.kind === 'manual' && <ManualForm employees={employees} onClose={onClose} />}
        {state?.kind === 'clock-out' && <ClockOutForm record={state.record} onClose={onClose} />}
        {state?.kind === 'correct' && (
          <CorrectionForm key={state.record.id} record={state.record} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Shared plumbing: refresh people queries, show conflicts inline and field errors on the form. */
function useAttendanceMutation<V>(
  fn: (v: V) => Promise<unknown>,
  success: string | ((r: unknown) => string),
  onClose: () => void,
  onError: (err: unknown) => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: peopleKeys.all });
      toast.success(typeof success === 'string' ? success : success(r));
      onClose();
    },
    onError,
  });
}

function useWallSchemaMessages() {
  const { t } = useTranslation();
  return { invalid: t('people.invalidDateTime') };
}

function ClockInForm({
  employees,
  onClose,
}: {
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const msg = useWallSchemaMessages();
  const [conflict, setConflict] = React.useState<string | null>(null);
  const schema = React.useMemo(
    () =>
      z.object({
        employeeId: z.string().min(1, t('people.shifts.chooseEmployeeError')),
        at: z.union([z.literal(''), z.string().regex(WALL, msg.invalid)]),
        notes: z.string().trim().max(255),
      }),
    [t, msg.invalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { employeeId: '', at: '', notes: '' },
  });
  const { errors } = form.formState;
  const save = useAttendanceMutation(
    (v: Values) =>
      api<AttendanceDto>('/attendance/clock-in', {
        method: 'POST',
        body: {
          employeeId: v.employeeId,
          at: v.at ? (wallTimeToIso(v.at, tz) ?? undefined) : undefined,
          notes: v.notes,
        },
      }),
    (r) => {
      const a = r as AttendanceDto;
      return t('people.attendance.clockedIn', {
        name: a.employee.name,
        time: f.dateTime(a.clockInAt),
      });
    },
    onClose,
    (err) => {
      const text = conflictText(err, t, f.dateTime);
      if (text) setConflict(text);
      else showApiError(err, form);
    },
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('people.attendance.clockIn')}</DialogTitle>
        <DialogDescription>{t('people.attendance.clockInDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="clock-in-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setConflict(null);
          save.mutate(v);
        })}
      >
        <ConflictAlert message={conflict} />
        <Field
          label={t('people.fields.employee')}
          htmlFor="ci-employee"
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
                  isDisabled={(e) =>
                    e.clockedInAt
                      ? t('people.attendance.alreadyIn', { time: f.dateTime(e.clockedInAt) })
                      : null
                  }
                />
              )}
            />
          )}
        </Field>
        <Field
          label={t('people.attendance.time')}
          htmlFor="ci-at"
          error={errors.at?.message}
          hint={t('people.attendance.timeHint')}
        >
          <Input type="datetime-local" {...form.register('at')} />
        </Field>
        <Field label={t('people.fields.notes')} htmlFor="ci-notes" error={errors.notes?.message}>
          <Input maxLength={255} {...form.register('notes')} />
        </Field>
        <p className="text-muted-foreground text-xs">{t('people.attendance.shiftLinkHint')}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="clock-in-form" loading={save.isPending}>
          {t('people.attendance.clockIn')}
        </Button>
      </DialogFooter>
    </>
  );
}

function ClockOutForm({ record, onClose }: { record: AttendanceDto; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const msg = useWallSchemaMessages();
  const [conflict, setConflict] = React.useState<string | null>(null);
  const schema = React.useMemo(
    () =>
      z.object({
        at: z.union([z.literal(''), z.string().regex(WALL, msg.invalid)]),
        notes: z.string().trim().max(255),
      }),
    [msg.invalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { at: '', notes: record.notes ?? '' },
  });
  const { errors } = form.formState;
  const save = useAttendanceMutation(
    (v: Values) =>
      api<AttendanceDto>(`/attendance/${record.id}/clock-out`, {
        method: 'POST',
        body: { at: v.at ? (wallTimeToIso(v.at, tz) ?? undefined) : undefined, notes: v.notes },
      }),
    (r) => {
      const a = r as AttendanceDto;
      return t('people.attendance.clockedOut', { name: a.employee.name, hours: a.hours ?? '0' });
    },
    onClose,
    (err) => {
      const text = conflictText(err, t, f.dateTime);
      if (text) setConflict(text);
      else showApiError(err, form);
    },
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t('people.attendance.clockOutTitle', { name: record.employee.name })}
        </DialogTitle>
        <DialogDescription>
          {t('people.attendance.clockedInAt', { time: f.dateTime(record.clockInAt) })}
        </DialogDescription>
      </DialogHeader>
      <form
        id="clock-out-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setConflict(null);
          save.mutate(v);
        })}
      >
        <ConflictAlert message={conflict} />
        <Field
          label={t('people.attendance.time')}
          htmlFor="co-at"
          error={errors.at?.message}
          hint={t('people.attendance.clockOutTimeHint', { hours: MAX_ATTENDANCE_HOURS })}
        >
          <Input
            type="datetime-local"
            min={isoToWallTime(record.clockInAt, tz)}
            {...form.register('at')}
          />
        </Field>
        <Field label={t('people.fields.notes')} htmlFor="co-notes" error={errors.notes?.message}>
          <Input maxLength={255} {...form.register('notes')} />
        </Field>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="clock-out-form" loading={save.isPending}>
          {t('people.attendance.clockOut')}
        </Button>
      </DialogFooter>
    </>
  );
}

function ManualForm({
  employees,
  onClose,
}: {
  employees: EmployeeDto[] | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const msg = useWallSchemaMessages();
  const [conflict, setConflict] = React.useState<string | null>(null);
  const schema = React.useMemo(
    () =>
      z
        .object({
          employeeId: z.string().min(1, t('people.shifts.chooseEmployeeError')),
          clockIn: z.string().regex(WALL, msg.invalid),
          clockOut: z.string().regex(WALL, msg.invalid),
          notes: z.string().trim().max(255),
        })
        .refine((v) => v.clockOut > v.clockIn, {
          message: t('people.attendance.outAfterIn'),
          path: ['clockOut'],
        }),
    [t, msg.invalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { employeeId: '', clockIn: '', clockOut: '', notes: '' },
  });
  const { errors } = form.formState;
  const save = useAttendanceMutation(
    (v: Values) =>
      api<AttendanceDto>('/attendance', {
        method: 'POST',
        body: {
          employeeId: v.employeeId,
          clockInAt: wallTimeToIso(v.clockIn, tz),
          clockOutAt: wallTimeToIso(v.clockOut, tz),
          notes: v.notes,
        },
      }),
    (r) => t('people.attendance.recorded', { name: (r as AttendanceDto).employee.name }),
    onClose,
    (err) => {
      const text = conflictText(err, t, f.dateTime);
      if (text) setConflict(text);
      else showApiError(err, form, { clockInAt: 'clockIn', clockOutAt: 'clockOut' });
    },
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('people.attendance.manual')}</DialogTitle>
        <DialogDescription>{t('people.attendance.manualDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="manual-attendance-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setConflict(null);
          save.mutate(v);
        })}
      >
        <ConflictAlert message={conflict} />
        <Field
          label={t('people.fields.employee')}
          htmlFor="ma-employee"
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
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('people.attendance.clockInAt')}
            htmlFor="ma-in"
            error={errors.clockIn?.message}
            required
          >
            <Input type="datetime-local" {...form.register('clockIn')} />
          </Field>
          <Field
            label={t('people.attendance.clockOutAt')}
            htmlFor="ma-out"
            error={errors.clockOut?.message}
            required
          >
            <Input type="datetime-local" {...form.register('clockOut')} />
          </Field>
        </div>
        <Field label={t('people.fields.notes')} htmlFor="ma-notes" error={errors.notes?.message}>
          <Input
            maxLength={255}
            placeholder={t('people.attendance.manualNotesPlaceholder')}
            {...form.register('notes')}
          />
        </Field>
        <p className="text-muted-foreground text-xs">{t('people.timesInZone', { zone: tz })}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="manual-attendance-form" loading={save.isPending}>
          {t('people.attendance.saveRecord')}
        </Button>
      </DialogFooter>
    </>
  );
}

function CorrectionForm({ record, onClose }: { record: AttendanceDto; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const msg = useWallSchemaMessages();
  const { confirm, dialog } = useConfirm();
  const [conflict, setConflict] = React.useState<string | null>(null);
  const schema = React.useMemo(
    () =>
      z
        .object({
          clockIn: z.string().regex(WALL, msg.invalid),
          clockOut: z.union([z.literal(''), z.string().regex(WALL, msg.invalid)]),
          notes: z.string().trim().max(255),
        })
        .refine((v) => !v.clockOut || v.clockOut > v.clockIn, {
          message: t('people.attendance.outAfterIn'),
          path: ['clockOut'],
        }),
    [t, msg.invalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      clockIn: isoToWallTime(record.clockInAt, tz),
      clockOut: isoToWallTime(record.clockOutAt, tz),
      notes: record.notes ?? '',
    },
  });
  const { errors } = form.formState;
  const onError = (err: unknown) => {
    const text = conflictText(err, t, f.dateTime);
    if (text) setConflict(text);
    else showApiError(err, form, { clockInAt: 'clockIn', clockOutAt: 'clockOut' });
  };
  const save = useAttendanceMutation(
    (v: Values) =>
      api<AttendanceDto>(`/attendance/${record.id}`, {
        method: 'PATCH',
        body: {
          clockInAt: wallTimeToIso(v.clockIn, tz),
          clockOutAt: v.clockOut ? wallTimeToIso(v.clockOut, tz) : null,
          notes: v.notes,
        },
      }),
    t('people.attendance.corrected', { name: record.employee.name }),
    onClose,
    onError,
  );

  const askDelete = () =>
    confirm({
      title: t('people.attendance.deleteTitle'),
      description: t('people.attendance.deleteDescription', {
        name: record.employee.name,
        time: f.dateTime(record.clockInAt),
      }),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/attendance/${record.id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: peopleKeys.all });
          toast.success(t('people.attendance.deleted'));
          onClose();
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t('people.attendance.correctTitle', { name: record.employee.name })}
        </DialogTitle>
        <DialogDescription>{t('people.attendance.correctDescription')}</DialogDescription>
      </DialogHeader>
      <form
        id="correct-attendance-form"
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setConflict(null);
          save.mutate(v);
        })}
      >
        <ConflictAlert message={conflict} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('people.attendance.clockInAt')}
            htmlFor="ca-in"
            error={errors.clockIn?.message}
            required
          >
            <Input type="datetime-local" {...form.register('clockIn')} />
          </Field>
          <Field
            label={t('people.attendance.clockOutAt')}
            htmlFor="ca-out"
            error={errors.clockOut?.message}
            hint={t('people.attendance.reopenHint')}
          >
            <Input type="datetime-local" {...form.register('clockOut')} />
          </Field>
        </div>
        <Field label={t('people.fields.notes')} htmlFor="ca-notes" error={errors.notes?.message}>
          <Input maxLength={255} {...form.register('notes')} />
        </Field>
        <p className="text-muted-foreground text-xs">
          {record.recordedBy
            ? t('people.attendance.recordedBy', { name: record.recordedBy.name })
            : null}{' '}
          {t('people.timesInZone', { zone: tz })}
        </p>
      </form>
      <DialogFooter className="sm:justify-between">
        <Button variant="ghost" className="text-destructive" onClick={askDelete}>
          <Trash2Icon /> {t('common.delete')}
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="correct-attendance-form" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </div>
      </DialogFooter>
      {dialog}
    </>
  );
}
