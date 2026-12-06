import type {
  AgingReportDto,
  LossReportDto,
  ProductionReportDto,
  SalesReportDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { DownloadIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { opsKeys, todayInZone } from '@/features/ops/queries';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { AgingReport, LossReport, ProductionReport, SalesReport } from './report-views';

export type ReportKey = 'sales' | 'aging' | 'production' | 'linen-loss';
const REPORT_KEYS: ReportKey[] = ['sales', 'aging', 'production', 'linen-loss'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type PresetKey = 'thisMonth' | 'lastMonth' | 'last30' | 'thisYear';

function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Date ranges (inclusive) computed from today's date in the workspace timezone. */
function presetRange(key: PresetKey, today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (key) {
    case 'thisMonth':
      return { from: `${y}-${pad(m)}-01`, to: today };
    case 'lastMonth': {
      const first = m === 1 ? `${y - 1}-12-01` : `${y}-${pad(m - 1)}-01`;
      return { from: first, to: shiftDays(`${y}-${pad(m)}-01`, -1) };
    }
    case 'last30':
      return { from: shiftDays(today, -29), to: today };
    case 'thisYear':
      return { from: `${y}-01-01`, to: today };
  }
}

export function ReportsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const [params, setParams] = useSearchParams();

  const tabParam = params.get('report') as ReportKey | null;
  const report: ReportKey = tabParam && REPORT_KEYS.includes(tabParam) ? tabParam : 'sales';
  const fallback = presetRange('thisMonth', today);
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const asOfParam = params.get('asOf');
  const from = fromParam && DATE_RE.test(fromParam) ? fromParam : fallback.from;
  const to = toParam && DATE_RE.test(toParam) ? toParam : fallback.to;
  const asOf = asOfParam && DATE_RE.test(asOfParam) ? asOfParam : today;
  const [exporting, setExporting] = React.useState(false);

  const update = (next: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(next)) p.set(k, v);
        return p;
      },
      { replace: true },
    );

  const periodValid = from <= to;
  const activePreset = (['thisMonth', 'lastMonth', 'last30', 'thisYear'] as PresetKey[]).find(
    (k) => {
      const r = presetRange(k, today);
      return r.from === from && r.to === to;
    },
  );

  const exportCsv = async () => {
    setExporting(true);
    try {
      const query = report === 'aging' ? { asOf } : { from, to };
      const name = report === 'aging' ? `aging-${asOf}.csv` : `${report}-${from}-${to}.csv`;
      await download(`/reports/${report}/export`, query, name);
    } catch (err) {
      showApiError(err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
      <PageHeader
        title={t('reports.title')}
        description={t('reports.description')}
        actions={
          can('reports.export') && (
            <Button
              variant="outline"
              onClick={() => void exportCsv()}
              loading={exporting}
              disabled={report !== 'aging' && !periodValid}
            >
              <DownloadIcon /> {t('reports.exportCsv')}
            </Button>
          )
        }
      />

      <Tabs value={report} onValueChange={(v) => update({ report: v })}>
        <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <TabsList className="w-full overflow-x-auto sm:w-auto">
            <TabsTrigger value="sales">{t('reports.tabs.sales')}</TabsTrigger>
            <TabsTrigger value="aging">{t('reports.tabs.aging')}</TabsTrigger>
            <TabsTrigger value="production">{t('reports.tabs.production')}</TabsTrigger>
            <TabsTrigger value="linen-loss">{t('reports.tabs.loss')}</TabsTrigger>
          </TabsList>

          {report === 'aging' ? (
            <div className="grid gap-1.5">
              <Label htmlFor="report-asof">{t('reports.asOf')}</Label>
              <Input
                id="report-asof"
                type="date"
                className="w-44"
                value={asOf}
                max={today}
                onChange={(e) => DATE_RE.test(e.target.value) && update({ asOf: e.target.value })}
              />
            </div>
          ) : (
            <fieldset className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <legend className="sr-only">{t('reports.period')}</legend>
              <div className="flex flex-wrap gap-1" role="group" aria-label={t('reports.presets')}>
                {(['thisMonth', 'lastMonth', 'last30', 'thisYear'] as PresetKey[]).map((k) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={activePreset === k ? 'secondary' : 'ghost'}
                    aria-pressed={activePreset === k}
                    onClick={() => update(presetRange(k, today))}
                  >
                    {t(`reports.preset.${k}`)}
                  </Button>
                ))}
              </div>
              <div className="flex gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="report-from">{t('reports.from')}</Label>
                  <Input
                    id="report-from"
                    type="date"
                    className="w-40"
                    value={from}
                    max={to}
                    aria-invalid={!periodValid || undefined}
                    onChange={(e) =>
                      DATE_RE.test(e.target.value) && update({ from: e.target.value })
                    }
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="report-to">{t('reports.to')}</Label>
                  <Input
                    id="report-to"
                    type="date"
                    className="w-40"
                    value={to}
                    min={from}
                    aria-invalid={!periodValid || undefined}
                    onChange={(e) => DATE_RE.test(e.target.value) && update({ to: e.target.value })}
                  />
                </div>
              </div>
            </fieldset>
          )}
        </div>

        {report !== 'aging' && !periodValid && (
          <p role="alert" className="text-destructive mb-4 text-sm">
            {t('reports.invalidPeriod')}
          </p>
        )}

        <TabsContent value="sales">
          <ReportQuery<SalesReportDto> report="sales" query={{ from, to }} enabled={periodValid}>
            {(data) => <SalesReport data={data} />}
          </ReportQuery>
        </TabsContent>
        <TabsContent value="aging">
          <ReportQuery<AgingReportDto> report="aging" query={{ asOf }} enabled>
            {(data) => <AgingReport data={data} />}
          </ReportQuery>
        </TabsContent>
        <TabsContent value="production">
          <ReportQuery<ProductionReportDto>
            report="production"
            query={{ from, to }}
            enabled={periodValid}
          >
            {(data) => <ProductionReport data={data} />}
          </ReportQuery>
        </TabsContent>
        <TabsContent value="linen-loss">
          <ReportQuery<LossReportDto>
            report="linen-loss"
            query={{ from, to }}
            enabled={periodValid}
          >
            {(data) => <LossReport data={data} />}
          </ReportQuery>
        </TabsContent>
      </Tabs>
    </motion.div>
  );
}

/** Fetches one report; keyed under `reports` so realtime changes refresh it. */
function ReportQuery<T>({
  report,
  query,
  enabled,
  children,
}: {
  report: ReportKey;
  query: Record<string, string>;
  enabled: boolean;
  children: (data: T) => React.ReactNode;
}) {
  const q = useQuery({
    queryKey: [...opsKeys.reports, report, query],
    queryFn: ({ signal }) => api<T>(`/reports/${report}`, { signal, query }),
    enabled,
    placeholderData: (prev) => prev,
  });
  if (!enabled) return null;
  if (q.isError)
    return (
      <Card>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Card>
    );
  if (!q.data)
    return (
      <div className="grid gap-4" aria-busy>
        <div className="grid gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[84px] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-xl" />
      </div>
    );
  return (
    <div className={q.isFetching ? 'opacity-70 transition-opacity' : undefined}>
      {children(q.data)}
    </div>
  );
}
