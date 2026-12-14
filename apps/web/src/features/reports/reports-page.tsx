import type {
  AgingReportDto,
  BatchCostListDto,
  CostPerKgDto,
  CustomerProfitabilityDto,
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
import { FeatureLocked } from '@/components/common/feature-locked';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBranches } from '@/features/admin-queries';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useFeature } from '@/features/auth/use-subscription';
import { opsKeys, todayInZone } from '@/features/ops/queries';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { BatchCostsReport, CostPerKgReport, ProfitabilityReport } from './costing-views';
import { AgingReport, LossReport, ProductionReport, SalesReport } from './report-views';

export type ReportKey =
  'sales' | 'aging' | 'production' | 'linen-loss' | 'cost-per-kg' | 'batch-costs' | 'profitability';
const REPORT_KEYS: ReportKey[] = [
  'sales',
  'aging',
  'production',
  'linen-loss',
  'cost-per-kg',
  'batch-costs',
  'profitability',
];
/** Costing reports: served under /costing, filterable by branch. */
const COSTING: Partial<Record<ReportKey, { path: string; exportPath?: string }>> = {
  'cost-per-kg': { path: '/costing/cost-per-kg' },
  'batch-costs': { path: '/costing/batches', exportPath: '/costing/batches/export' },
  profitability: { path: '/costing/customers', exportPath: '/costing/customers/export' },
};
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
  const costing = COSTING[report];
  // Costing reports belong to the advancedReports plan feature (the API enforces it).
  const advanced = useFeature('advancedReports');
  const locked = !!costing && !advanced;
  const branchParam = params.get('branchId') ?? '';
  const pageParam = Math.max(1, Number(params.get('page')) || 1);
  const branchQuery: Record<string, string> = branchParam ? { branchId: branchParam } : {};

  const update = (next: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        if (!('page' in next)) p.delete('page');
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
      const query = report === 'aging' ? { asOf } : { from, to, ...(costing ? branchQuery : {}) };
      const name = report === 'aging' ? `aging-${asOf}.csv` : `${report}-${from}-${to}.csv`;
      await download(costing?.exportPath ?? `/reports/${report}/export`, query, name);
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
          can('reports.export') &&
          !locked &&
          (!costing || costing.exportPath) && (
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
            {advanced && (
              <>
                <TabsTrigger value="cost-per-kg">{t('reports.tabs.costPerKg')}</TabsTrigger>
                <TabsTrigger value="batch-costs">{t('reports.tabs.batchCosts')}</TabsTrigger>
                <TabsTrigger value="profitability">{t('reports.tabs.profitability')}</TabsTrigger>
              </>
            )}
          </TabsList>

          {locked ? null : report === 'aging' ? (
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
              <div className="flex flex-wrap gap-2">
                {costing && (
                  <BranchFilter value={branchParam} onChange={(v) => update({ branchId: v })} />
                )}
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

        {locked && <FeatureLocked feature="advancedReports" />}

        {report !== 'aging' && !locked && !periodValid && (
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
        {advanced && (
          <>
            <TabsContent value="cost-per-kg">
              <ReportQuery<CostPerKgDto>
                report="cost-per-kg"
                query={{ from, to, ...branchQuery }}
                enabled={periodValid}
              >
                {(data) => <CostPerKgReport data={data} />}
              </ReportQuery>
            </TabsContent>
            <TabsContent value="batch-costs">
              <ReportQuery<BatchCostListDto>
                report="batch-costs"
                query={{ from, to, ...branchQuery, page: String(pageParam), pageSize: '25' }}
                enabled={periodValid}
              >
                {(data) => (
                  <BatchCostsReport
                    data={data}
                    onPageChange={(page) => update({ page: String(page) })}
                  />
                )}
              </ReportQuery>
            </TabsContent>
            <TabsContent value="profitability">
              <ReportQuery<CustomerProfitabilityDto>
                report="profitability"
                query={{ from, to, ...branchQuery }}
                enabled={periodValid}
              >
                {(data) => <ProfitabilityReport data={data} />}
              </ReportQuery>
            </TabsContent>
          </>
        )}
      </Tabs>
    </motion.div>
  );
}

/** Branches the user may report on; hidden when they work in a single branch. */
function BranchFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const { can, session } = useAuth();
  const branches = useBranches();
  const user = session?.user;
  if (!can('branches.view') || !branches.data || !user) return null;
  const options = branches.data.filter((b) => user.allBranches || user.branchIds.includes(b.id));
  if (options.length < 2) return null;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="report-branch">{t('reports.branch')}</Label>
      <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? '' : v)}>
        <SelectTrigger id="report-branch" className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">
            {user.allBranches ? t('reports.allBranches') : t('reports.myBranches')}
          </SelectItem>
          {options.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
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
    queryFn: ({ signal }) =>
      api<T>(COSTING[report]?.path ?? `/reports/${report}`, { signal, query }),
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
