import type { ProductionStatsDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { todayInZone } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { useDuration } from './common';
import { prodKeys } from './queries';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function shift(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card>
      <CardContent>
        <p className="text-muted-foreground text-[13px]">{label}</p>
        <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</p>
        {hint && <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p>}
      </CardContent>
    </Card>
  );
}

/** Measured output, machine utilization, operator output and QC figures for a period. */
export function PerformanceTab({ branchId }: { branchId?: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const { tenant } = useSession();
  const duration = useDuration();
  const today = todayInZone(tenant.settings.timezone);
  const [from, setFrom] = React.useState(() => shift(today, -6));
  const [to, setTo] = React.useState(today);
  const valid = from <= to;

  const q = useQuery({
    queryKey: [...prodKeys.stats, { branchId, from, to }],
    queryFn: ({ signal }) =>
      api<ProductionStatsDto>('/production/stats', { signal, query: { branchId, from, to } }),
    enabled: valid,
    placeholderData: (prev) => prev,
  });
  const pct = (v: number | null) => (v == null ? '—' : `${v}%`);

  return (
    <div className="grid gap-5">
      <fieldset className="flex flex-wrap items-end gap-3">
        <legend className="sr-only">{t('production.performance.period')}</legend>
        <div className="grid gap-1.5">
          <Label htmlFor="perf-from">{t('production.performance.from')}</Label>
          <Input
            id="perf-from"
            type="date"
            className="w-40"
            value={from}
            max={to}
            aria-invalid={!valid || undefined}
            onChange={(e) => DATE_RE.test(e.target.value) && setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="perf-to">{t('production.performance.to')}</Label>
          <Input
            id="perf-to"
            type="date"
            className="w-40"
            value={to}
            min={from}
            max={today}
            aria-invalid={!valid || undefined}
            onChange={(e) => DATE_RE.test(e.target.value) && setTo(e.target.value)}
          />
        </div>
        {can('reports.view') && (
          <Link
            to={`/reports?report=batch-costs&from=${from}&to=${to}`}
            className="text-primary mb-2 text-sm hover:underline"
          >
            {t('production.performance.costs')}
          </Link>
        )}
      </fieldset>
      {!valid && (
        <p role="alert" className="text-destructive text-sm">
          {t('production.performance.invalidPeriod')}
        </p>
      )}
      {q.isError ? (
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : !q.data ? (
        <Skeleton className="h-64" />
      ) : (
        <div className={q.isFetching ? 'grid gap-5 opacity-70' : 'grid gap-5'}>
          <section
            aria-label={t('production.performance.summary')}
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            <Stat
              label={t('production.performance.kgWashed')}
              value={t('production.kg', { value: f.number(Number(q.data.totals.kgWashed)) })}
              hint={t('production.performance.washBatches', {
                count: q.data.totals.washBatches,
              })}
            />
            <Stat
              label={t('production.performance.rewashRate')}
              value={pct(q.data.totals.rewashRate)}
              hint={t('production.performance.rewashBatches', {
                count: q.data.totals.rewashBatches,
              })}
            />
            <Stat
              label={t('production.performance.averageBatch')}
              value={duration(
                q.data.totals.averageBatchMinutes == null
                  ? null
                  : Math.round(q.data.totals.averageBatchMinutes),
              )}
              hint={t('production.performance.delayed', {
                count: q.data.totals.delayedBatches,
              })}
            />
            <Stat
              label={t('production.performance.qcFailureRate')}
              value={pct(q.data.quality.failureRate)}
              hint={t('production.performance.inspections', {
                count: q.data.quality.inspections,
                failed: q.data.quality.failed,
              })}
            />
          </section>

          <Card className="gap-0 p-0">
            <CardHeader className="py-4">
              <CardTitle>{t('production.performance.machines')}</CardTitle>
              <CardDescription>
                {t('production.performance.utilizationNote', {
                  hours: q.data.workingHoursPerDay,
                })}
              </CardDescription>
            </CardHeader>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">{t('production.fields.machine')}</TableHead>
                    <TableHead className="text-right">{t('production.fields.batches')}</TableHead>
                    <TableHead className="text-right">{t('production.fields.weightKg')}</TableHead>
                    <TableHead className="text-right">
                      {t('production.performance.runningHours')}
                    </TableHead>
                    <TableHead className="text-right">
                      {t('production.performance.averageLoad')}
                    </TableHead>
                    <TableHead className="pr-6 text-right">
                      {t('production.performance.utilization')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {q.data.machines.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-muted-foreground py-6 text-center">
                        {t('production.performance.noMachines')}
                      </TableCell>
                    </TableRow>
                  )}
                  {q.data.machines.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="pl-6">
                        <Link to={`/machines/${m.id}`} className="font-medium hover:underline">
                          {m.code}
                        </Link>
                        <span className="text-muted-foreground ml-1.5 text-xs">{m.name}</span>
                      </TableCell>
                      <TableCell className="tabular text-right">{f.number(m.batches)}</TableCell>
                      <TableCell className="tabular text-right">{f.number(Number(m.kg))}</TableCell>
                      <TableCell className="tabular text-right">{m.runningHours}</TableCell>
                      <TableCell className="tabular text-right">
                        {m.averageLoadFactor == null
                          ? '—'
                          : `${Math.round(m.averageLoadFactor * 100)}%`}
                      </TableCell>
                      <TableCell className="tabular pr-6 text-right">
                        {`${m.utilizationPercent}%`}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="gap-0 p-0">
              <CardHeader className="py-4">
                <CardTitle>{t('production.performance.operators')}</CardTitle>
              </CardHeader>
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">{t('production.fields.operator')}</TableHead>
                    <TableHead className="text-right">{t('production.fields.batches')}</TableHead>
                    <TableHead className="text-right">{t('production.fields.weightKg')}</TableHead>
                    <TableHead className="pr-6 text-right">
                      {t('production.performance.runningHours')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {q.data.operators.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-muted-foreground py-6 text-center">
                        {t('production.performance.noOperators')}
                      </TableCell>
                    </TableRow>
                  )}
                  {q.data.operators.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell className="pl-6 font-medium">{o.name}</TableCell>
                      <TableCell className="tabular text-right">{f.number(o.batches)}</TableCell>
                      <TableCell className="tabular text-right">{f.number(Number(o.kg))}</TableCell>
                      <TableCell className="tabular pr-6 text-right">{o.runningHours}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('production.performance.quality')}</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-4 text-sm">
                  {(
                    [
                      ['inspections', q.data.quality.inspections],
                      ['failed', q.data.quality.failed],
                      ['rewashPieces', q.data.quality.rewashPieces],
                      ['stainedPieces', q.data.quality.stainedPieces],
                      ['damagedPieces', q.data.quality.damagedPieces],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-muted-foreground text-xs">
                        {t(`production.performance.q.${k}`)}
                      </dt>
                      <dd className="tabular text-lg font-semibold">{f.number(v)}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
