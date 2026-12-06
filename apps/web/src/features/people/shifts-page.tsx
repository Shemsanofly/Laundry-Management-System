import type { ShiftDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarClockIcon,
  CalendarRangeIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { todayInZone } from '@/features/ops/queries';
import { useDayFormatters } from '@/features/reports/chart-theme';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { BranchFilter, ShiftStatusBadge } from './people-bits';
import {
  ALL,
  addDays,
  dayInZone,
  daysBetween,
  peopleKeys,
  startOfWeek,
  timeInZone,
  useActiveEmployees,
} from './queries';
import { BulkShiftDialog, ShiftDialog, type ShiftDialogTarget } from './shift-dialogs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface Row {
  id: string;
  name: string;
  number: string;
  active: boolean;
}

export function ShiftsPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const today = todayInZone(tz);
  const d = useDayFormatters();
  const [params, setParams] = useSearchParams();
  const weekParam = params.get('week');
  const weekStart = startOfWeek(weekParam && DATE_RE.test(weekParam) ? weekParam : today);
  const weekEnd = addDays(weekStart, 6);
  const days = daysBetween(weekStart, weekEnd);
  const [branchId, setBranchId] = React.useState(ALL);
  const [target, setTarget] = React.useState<ShiftDialogTarget | null>(null);
  const [bulkOpen, setBulkOpen] = React.useState(false);
  const editable = can('employees.edit');

  const setWeek = (day: string) =>
    setParams(
      (p) => {
        p.set('week', startOfWeek(day));
        return p;
      },
      { replace: true },
    );

  const branch = branchId === ALL ? undefined : branchId;
  const shifts = useQuery({
    queryKey: [...peopleKeys.shifts, { from: weekStart, to: weekEnd, branch }],
    queryFn: ({ signal }) =>
      api<{ data: ShiftDto[] }>('/shifts', {
        signal,
        query: { from: weekStart, to: weekEnd, branchId: branch },
      }).then((r) => r.data),
    placeholderData: (prev) => prev,
  });
  const employees = useActiveEmployees(branch);

  // One row per active employee, plus anyone (e.g. now inactive) who has a shift this week.
  const rows = React.useMemo<Row[]>(() => {
    const map = new Map<string, Row>();
    for (const e of employees.data ?? [])
      map.set(e.id, { id: e.id, name: e.name, number: e.employeeNumber, active: true });
    for (const s of shifts.data ?? [])
      if (!map.has(s.employee.id))
        map.set(s.employee.id, {
          id: s.employee.id,
          name: s.employee.name,
          number: s.employee.employeeNumber,
          active: false,
        });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [employees.data, shifts.data]);

  const byCell = React.useMemo(() => {
    const map = new Map<string, ShiftDto[]>();
    for (const s of shifts.data ?? []) {
      const key = `${s.employee.id}|${dayInZone(s.startsAt, tz)}`;
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return map;
  }, [shifts.data, tz]);

  const weekdayFmt = React.useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language === 'sw' ? 'sw-TZ' : 'en-GB', {
        weekday: 'short',
        timeZone: 'UTC',
      }),
    [i18n.language],
  );

  const totalHours = (shifts.data ?? []).reduce((n, s) => n + Number(s.hours), 0);
  const counts = (shifts.data ?? []).reduce<Record<string, number>>((acc, s) => {
    acc[s.status] = (acc[s.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <PageHeader
        title={t('people.shifts.title')}
        description={t('people.shifts.description')}
        actions={
          editable && (
            <>
              <Button variant="outline" onClick={() => setBulkOpen(true)}>
                <CalendarRangeIcon /> {t('people.shifts.bulk.open')}
              </Button>
              <Button onClick={() => setTarget({ mode: 'create' })}>
                <PlusIcon /> {t('people.shifts.add')}
              </Button>
            </>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1" role="group" aria-label={t('people.shifts.week')}>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setWeek(addDays(weekStart, -7))}
            aria-label={t('people.shifts.previousWeek')}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setWeek(addDays(weekStart, 7))}
            aria-label={t('people.shifts.nextWeek')}
          >
            <ChevronRightIcon />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setWeek(today)}
            disabled={weekStart === startOfWeek(today)}
          >
            {t('people.shifts.thisWeek')}
          </Button>
          <h2 className="ml-2 text-sm font-medium" aria-live="polite">
            {t('people.periodLabel', { from: d.longDay(weekStart), to: d.longDay(weekEnd) })}
          </h2>
        </div>
        <BranchFilter value={branchId} onChange={setBranchId} />
      </div>

      {shifts.data && shifts.data.length > 0 && (
        <p className="text-muted-foreground mb-3 text-sm">
          {t('people.shifts.weekSummary', {
            count: shifts.data.length,
            hours: totalHours.toFixed(1),
          })}
          {(counts.LATE ?? 0) > 0 && ` · ${t('people.shifts.lateCount', { count: counts.LATE })}`}
          {(counts.ABSENT ?? 0) > 0 &&
            ` · ${t('people.shifts.absentCount', { count: counts.ABSENT })}`}
        </p>
      )}

      {shifts.isError ? (
        <ErrorState
          error={shifts.error}
          onRetry={() => void shifts.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : !shifts.data || !employees.data ? (
        <Skeleton className="h-72 rounded-xl" />
      ) : !rows.length ? (
        <Card>
          <EmptyState
            icon={CalendarClockIcon}
            title={t('people.shifts.noEmployees')}
            description={t('people.shifts.noEmployeesDescription')}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] border-collapse text-sm">
              <caption className="sr-only">
                {t('people.shifts.tableCaption', {
                  from: d.longDay(weekStart),
                  to: d.longDay(weekEnd),
                })}
              </caption>
              <thead className="bg-muted/40">
                <tr>
                  <th scope="col" className="w-48 px-3 py-2 text-left font-medium">
                    {t('people.fields.employee')}
                  </th>
                  {days.map((day) => (
                    <th
                      key={day}
                      scope="col"
                      className={cn(
                        'px-2 py-2 text-left font-medium',
                        day === today && 'text-primary',
                      )}
                    >
                      <span className="block">
                        {weekdayFmt.format(new Date(`${day}T00:00:00Z`))}
                      </span>
                      <span className="text-muted-foreground block text-xs font-normal">
                        {d.day(day)}
                        {day === today && (
                          <span className="text-primary ml-1">· {t('people.today')}</span>
                        )}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="block font-medium">{r.name}</span>
                      <span className="text-muted-foreground block font-mono text-xs">
                        {r.number}
                        {!r.active && ` · ${t('people.employeeStatus.INACTIVE')}`}
                      </span>
                    </th>
                    {days.map((day) => {
                      const cell = byCell.get(`${r.id}|${day}`) ?? [];
                      return (
                        <td
                          key={day}
                          className={cn('px-1.5 py-1.5', day === today && 'bg-primary/[0.03]')}
                        >
                          <div className="grid gap-1">
                            {cell.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setTarget({ mode: 'edit', shift: s })}
                                className="hover:bg-accent focus-visible:ring-ring/40 rounded-md border px-2 py-1.5 text-left outline-none focus-visible:ring-[3px]"
                                aria-label={t('people.shifts.shiftLabel', {
                                  name: r.name,
                                  start: timeInZone(s.startsAt, tz),
                                  end: timeInZone(s.endsAt, tz),
                                  status: t(`people.shiftStatus.${s.status}`),
                                })}
                              >
                                <span className="tabular block text-xs font-medium">
                                  {timeInZone(s.startsAt, tz)}–{timeInZone(s.endsAt, tz)}
                                </span>
                                {s.task && (
                                  <span className="text-muted-foreground block truncate text-xs">
                                    {s.task}
                                  </span>
                                )}
                                <span className="mt-1 block">
                                  <ShiftStatusBadge status={s.status} lateMinutes={s.lateMinutes} />
                                </span>
                              </button>
                            ))}
                            {editable && r.active && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-muted-foreground h-7 w-full justify-center opacity-60 hover:opacity-100 focus-visible:opacity-100"
                                onClick={() => setTarget({ mode: 'create', employeeId: r.id, day })}
                                aria-label={t('people.shifts.addFor', {
                                  name: r.name,
                                  day: d.longDay(day),
                                })}
                              >
                                <PlusIcon />
                              </Button>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <ShiftDialog target={target} employees={employees.data} onClose={() => setTarget(null)} />
      <BulkShiftDialog
        open={bulkOpen}
        from={weekStart < today ? (weekEnd < today ? weekStart : today) : weekStart}
        to={weekEnd}
        employees={employees.data}
        onClose={() => setBulkOpen(false)}
      />
    </>
  );
}
