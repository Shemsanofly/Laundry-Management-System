import type { AttendanceDto, AttendanceSummaryDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ClipboardPenIcon, LogInIcon, LogOutIcon, PencilIcon, TimerIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { AttendanceDialog, type AttendanceDialogState } from './attendance-dialogs';
import { BranchFilter } from './people-bits';
import { ALL, peopleKeys, startOfWeek, timeInZone, useActiveEmployees } from './queries';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function AttendancePage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const today = todayInZone(tz);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'summary' ? 'summary' : 'records';
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const from = fromParam && DATE_RE.test(fromParam) ? fromParam : startOfWeek(today);
  const to = toParam && DATE_RE.test(toParam) ? toParam : today;
  const periodValid = from <= to;
  const [branchId, setBranchId] = React.useState(ALL);
  const [openOnly, setOpenOnly] = React.useState(false);
  const [dialog, setDialog] = React.useState<AttendanceDialogState | null>(null);
  const editable = can('employees.edit');
  const branch = branchId === ALL ? undefined : branchId;
  const employees = useActiveEmployees(branch);

  const update = (next: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader
        title={t('people.attendance.title')}
        description={t('people.attendance.description')}
        actions={
          editable && (
            <>
              <Button variant="outline" onClick={() => setDialog({ kind: 'manual' })}>
                <ClipboardPenIcon /> {t('people.attendance.manual')}
              </Button>
              <Button onClick={() => setDialog({ kind: 'clock-in' })}>
                <LogInIcon /> {t('people.attendance.clockIn')}
              </Button>
            </>
          )
        }
      />
      <Tabs value={tab} onValueChange={(v) => update({ tab: v === 'summary' ? v : null })}>
        <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <TabsList>
            <TabsTrigger value="records">{t('people.attendance.records')}</TabsTrigger>
            <TabsTrigger value="summary">{t('people.attendance.summary')}</TabsTrigger>
          </TabsList>
          <fieldset className="flex flex-wrap items-end gap-2">
            <legend className="sr-only">{t('people.attendance.filters')}</legend>
            <div className="grid gap-1.5">
              <Label htmlFor="att-from">{t('people.from')}</Label>
              <Input
                id="att-from"
                type="date"
                className="w-40"
                value={from}
                max={to}
                aria-invalid={!periodValid || undefined}
                onChange={(e) => DATE_RE.test(e.target.value) && update({ from: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="att-to">{t('people.to')}</Label>
              <Input
                id="att-to"
                type="date"
                className="w-40"
                value={to}
                min={from}
                aria-invalid={!periodValid || undefined}
                onChange={(e) => DATE_RE.test(e.target.value) && update({ to: e.target.value })}
              />
            </div>
            <BranchFilter value={branchId} onChange={setBranchId} className="w-44" />
            {tab === 'records' && (
              <div className="flex h-9 items-center gap-2">
                <Switch id="att-open" checked={openOnly} onCheckedChange={setOpenOnly} />
                <Label htmlFor="att-open" className="font-normal">
                  {t('people.attendance.openOnly')}
                </Label>
              </div>
            )}
          </fieldset>
        </div>
        {!periodValid && (
          <p role="alert" className="text-destructive mb-4 text-sm">
            {t('people.invalidPeriod')}
          </p>
        )}
        <TabsContent value="records">
          {periodValid && (
            <RecordsTable
              from={from}
              to={to}
              branchId={branch}
              openOnly={openOnly}
              tz={tz}
              onAction={setDialog}
            />
          )}
        </TabsContent>
        <TabsContent value="summary">
          {periodValid && <SummaryTable from={from} to={to} branchId={branch} />}
        </TabsContent>
      </Tabs>
      <AttendanceDialog state={dialog} employees={employees.data} onClose={() => setDialog(null)} />
    </>
  );
}

function RecordsTable({
  from,
  to,
  branchId,
  openOnly,
  tz,
  onAction,
}: {
  from: string;
  to: string;
  branchId?: string;
  openOnly: boolean;
  tz: string;
  onAction: (s: AttendanceDialogState) => void;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const f = useFormatters();
  const editable = can('employees.edit');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [from, to, branchId, openOnly]);
  const query = useQuery({
    queryKey: [...peopleKeys.attendance, 'list', { from, to, branchId, openOnly, page }],
    queryFn: ({ signal }) =>
      api<Paginated<AttendanceDto>>('/attendance', {
        signal,
        query: { from, to, branchId, openOnly, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<AttendanceDto, unknown>[]>(
    () => [
      {
        id: 'employee',
        header: t('people.fields.employee'),
        cell: ({ row: { original: a } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{a.employee.name}</div>
            <div className="text-muted-foreground truncate text-xs">
              <span className="font-mono">{a.employee.employeeNumber}</span> · {a.branch.code}
            </div>
          </div>
        ),
      },
      {
        id: 'in',
        header: t('people.attendance.clockInAt'),
        cell: ({ row }) => <span className="tabular">{f.dateTime(row.original.clockInAt)}</span>,
      },
      {
        id: 'out',
        header: t('people.attendance.clockOutAt'),
        cell: ({ row: { original: a } }) =>
          a.clockOutAt ? (
            <span className="tabular">{f.dateTime(a.clockOutAt)}</span>
          ) : (
            <Badge variant="info">{t('people.attendance.stillIn')}</Badge>
          ),
      },
      {
        id: 'hours',
        header: () => <span className="block text-right">{t('people.attendance.hours')}</span>,
        cell: ({ row }) => (
          <span className="tabular block text-right">{row.original.hours ?? '—'}</span>
        ),
      },
      {
        id: 'shift',
        header: t('people.attendance.shift'),
        cell: ({ row: { original: a } }) =>
          a.shift ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="tabular">
                {timeInZone(a.shift.startsAt, tz)}–{timeInZone(a.shift.endsAt, tz)}
              </span>
              {a.lateMinutes != null && a.lateMinutes > 0 ? (
                <Badge variant="warning">
                  {t('people.shiftStatusLate', { minutes: a.lateMinutes })}
                </Badge>
              ) : (
                <Badge variant="success">{t('people.attendance.onTime')}</Badge>
              )}
            </div>
          ) : (
            <span className="text-muted-foreground text-xs">{t('people.attendance.noShift')}</span>
          ),
      },
      {
        id: 'notes',
        header: t('people.fields.notes'),
        cell: ({ row }) => (
          <span className="text-muted-foreground line-clamp-2 max-w-56 text-xs">
            {row.original.notes ?? '—'}
          </span>
        ),
      },
      ...(editable
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t('people.actions')}</span>,
              cell: ({ row: { original: a } }: { row: { original: AttendanceDto } }) => (
                <div className="flex justify-end gap-1">
                  {!a.clockOutAt && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAction({ kind: 'clock-out', record: a });
                      }}
                    >
                      <LogOutIcon /> {t('people.attendance.clockOut')}
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('people.attendance.correctTitle', { name: a.employee.name })}
                    onClick={(e) => {
                      e.stopPropagation();
                      onAction({ kind: 'correct', record: a });
                    }}
                  >
                    <PencilIcon />
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<AttendanceDto, unknown>,
          ]
        : []),
    ],
    [t, f, tz, editable, onAction],
  );

  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  return (
    <DataTable
      columns={columns}
      data={query.data?.data}
      meta={query.data?.meta}
      onPageChange={setPage}
      loading={query.isFetching}
      getRowId={(a) => a.id}
      empty={
        <EmptyState
          icon={TimerIcon}
          title={t('people.attendance.empty')}
          description={t('people.attendance.emptyDescription')}
        />
      }
    />
  );
}

function SummaryTable({ from, to, branchId }: { from: string; to: string; branchId?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const query = useQuery({
    queryKey: [...peopleKeys.attendance, 'summary', { from, to, branchId }],
    queryFn: ({ signal }) =>
      api<AttendanceSummaryDto>('/attendance/summary', {
        signal,
        query: { from, to, branchId },
      }),
    placeholderData: (prev) => prev,
  });
  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  if (!query.data) return <Skeleton className="h-64 rounded-xl" />;
  const data = query.data;
  if (!data.rows.length)
    return (
      <Card>
        <EmptyState
          icon={TimerIcon}
          title={t('people.attendance.summaryEmpty')}
          description={t('people.attendance.emptyDescription')}
        />
      </Card>
    );
  const showCost = data.totals.estimatedLabourCost != null;
  const num = (v: number) => f.number(v);
  return (
    <div className="grid gap-3">
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('people.fields.employee')}</TableHead>
                <TableHead className="text-right">{t('people.attendance.scheduled')}</TableHead>
                <TableHead className="text-right">{t('people.attendance.attended')}</TableHead>
                <TableHead className="text-right">{t('people.attendance.late')}</TableHead>
                <TableHead className="text-right">{t('people.attendance.absent')}</TableHead>
                <TableHead className="text-right">
                  {t('people.attendance.scheduledHours')}
                </TableHead>
                <TableHead className="text-right">{t('people.attendance.hoursWorked')}</TableHead>
                <TableHead className="text-right">{t('people.attendance.open')}</TableHead>
                {showCost && (
                  <TableHead className="text-right">{t('people.attendance.labourCost')}</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.employee.id}>
                  <TableCell>
                    <span className="font-medium">{r.employee.name}</span>
                    <span className="text-muted-foreground ml-1.5 text-xs">
                      {r.employee.employeeNumber} · {r.branch.code}
                    </span>
                  </TableCell>
                  <TableCell className="tabular text-right">{num(r.scheduledShifts)}</TableCell>
                  <TableCell className="tabular text-right">{num(r.attendedShifts)}</TableCell>
                  <TableCell className="tabular text-right">
                    {r.lateCount > 0 ? <Badge variant="warning">{num(r.lateCount)}</Badge> : num(0)}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {r.absentShifts > 0 ? (
                      <Badge variant="destructive">{num(r.absentShifts)}</Badge>
                    ) : (
                      num(0)
                    )}
                  </TableCell>
                  <TableCell className="tabular text-right">{r.scheduledHours}</TableCell>
                  <TableCell className="tabular text-right font-medium">{r.hoursWorked}</TableCell>
                  <TableCell className="tabular text-right">{num(r.openRecords)}</TableCell>
                  {showCost && (
                    <TableCell className="tabular text-right">
                      {r.estimatedLabourCost != null ? f.money(r.estimatedLabourCost, 'TZS') : '—'}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
            <tfoot className="bg-muted/40 border-t">
              <TableRow className="font-medium">
                <TableCell>{t('people.attendance.total')}</TableCell>
                <TableCell className="tabular text-right">
                  {num(data.totals.scheduledShifts)}
                </TableCell>
                <TableCell className="tabular text-right">
                  {num(data.totals.attendedShifts)}
                </TableCell>
                <TableCell className="tabular text-right">{num(data.totals.lateCount)}</TableCell>
                <TableCell className="tabular text-right">
                  {num(data.totals.absentShifts)}
                </TableCell>
                <TableCell className="tabular text-right">{data.totals.scheduledHours}</TableCell>
                <TableCell className="tabular text-right">{data.totals.hoursWorked}</TableCell>
                <TableCell className="tabular text-right">{num(data.totals.openRecords)}</TableCell>
                {showCost && (
                  <TableCell className="tabular text-right">
                    {f.money(data.totals.estimatedLabourCost!, 'TZS')}
                  </TableCell>
                )}
              </TableRow>
            </tfoot>
          </Table>
        </div>
      </Card>
      <p className="text-muted-foreground text-xs">
        {t('people.attendance.summaryNote')}
        {showCost && ` ${t('people.attendance.labourCostNote')}`}
      </p>
    </div>
  );
}
