import type { RevenueReport } from '@linenflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DownloadIcon, WalletIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useDayFormatters } from '@/features/reports/chart-theme';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi, platformDownload } from '@/lib/platform-api';
import { PageSkeleton, Section, Stat, showPlatformError } from './platform-ui';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function RevenuePage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const d = useDayFormatters();
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [downloading, setDownloading] = React.useState<string | null>(null);
  const range = {
    from: MONTH.test(from) ? from : undefined,
    to: MONTH.test(to) ? to : undefined,
  };
  const query = useQuery({
    queryKey: ['platform', 'revenue', range],
    queryFn: ({ signal }) => platformApi<RevenueReport>('/revenue', { signal, query: range }),
    placeholderData: keepPreviousData,
  });

  const download = async (kind: 'payments' | 'monthly') => {
    setDownloading(kind);
    try {
      await platformDownload('/revenue/export', { ...range, kind }, `revenue-${kind}.csv`);
    } catch (err) {
      showPlatformError(err);
    } finally {
      setDownloading(null);
    }
  };

  const report = query.data;
  const currencies = report ? [...new Set(report.byMonth.map((r) => r.currency))].sort() : [];
  const months = report ? [...new Set(report.byMonth.map((r) => r.month))].sort().reverse() : [];
  const cell = (month: string, currency: string) =>
    report?.byMonth.find((r) => r.month === month && r.currency === currency);

  return (
    <>
      <PageHeader
        title={t('platform.revenue.title')}
        description={t('platform.revenue.description')}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              loading={downloading === 'payments'}
              onClick={() => void download('payments')}
            >
              <DownloadIcon /> {t('platform.revenue.exportPayments')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={downloading === 'monthly'}
              onClick={() => void download('monthly')}
            >
              <DownloadIcon /> {t('platform.revenue.exportMonthly')}
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="rev-from">{t('platform.revenue.from')}</Label>
          <Input
            id="rev-from"
            type="month"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="rev-to">{t('platform.revenue.to')}</Label>
          <Input id="rev-to" type="month" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {(from || to) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFrom('');
              setTo('');
            }}
          >
            {t('platform.revenue.last12')}
          </Button>
        )}
      </div>
      {query.isPending ? (
        <PageSkeleton />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <div className="grid gap-4">
          <p className="text-muted-foreground text-sm">
            {t('platform.revenue.range', { from: d.month(report!.from), to: d.month(report!.to) })}
            {' · '}
            {t('platform.revenue.noConversion')}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {report!.totals.length === 0 ? (
              <Stat
                label={t('platform.revenue.collected')}
                value={f.number(0)}
                hint={t('platform.revenue.noPayments')}
              />
            ) : (
              report!.totals.map((r) => (
                <Stat
                  key={r.currency}
                  label={t('platform.revenue.collectedIn', { currency: r.currency })}
                  value={f.money(r.total, r.currency)}
                  hint={t('platform.revenue.payments', { count: r.count })}
                  icon={WalletIcon}
                />
              ))
            )}
          </div>
          <Section title={t('platform.revenue.mrr')} description={t('platform.revenue.mrrHint')}>
            {report!.contractedMrr.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('platform.revenue.noActive')}</p>
            ) : (
              <ul className="grid gap-1.5 text-sm">
                {report!.contractedMrr.map((m) => (
                  <li key={m.currency} className="flex items-center justify-between gap-2">
                    <span>{t('platform.revenue.subscriptions', { count: m.subscriptions })}</span>
                    <span className="tabular font-semibold">{f.money(m.amount, m.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title={t('platform.revenue.byMonth')}>
            {months.length === 0 ? (
              <EmptyState icon={WalletIcon} title={t('platform.revenue.noPayments')} />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('platform.overview.month')}</TableHead>
                      {currencies.map((c) => (
                        <TableHead key={c} className="text-right">
                          {c}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {months.map((m) => (
                      <TableRow key={m}>
                        <TableCell>{d.month(m)}</TableCell>
                        {currencies.map((c) => {
                          const r = cell(m, c);
                          return (
                            <TableCell key={c} className="tabular text-right">
                              {r ? f.money(r.total, c) : '—'}
                              {r && (
                                <div className="text-muted-foreground text-xs">
                                  {t('platform.revenue.payments', { count: r.count })}
                                </div>
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>
          <Section title={t('platform.revenue.byPlan')}>
            {report!.byPlan.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('platform.revenue.noPayments')}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('platform.tenants.plan')}</TableHead>
                    <TableHead className="text-right">{t('platform.revenue.collected')}</TableHead>
                    <TableHead className="text-right">{t('platform.revenue.count')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report!.byPlan.map((r) => (
                    <TableRow key={`${r.plan.id}-${r.currency}`}>
                      <TableCell>{r.plan.name}</TableCell>
                      <TableCell className="tabular text-right">
                        {f.money(r.total, r.currency)}
                      </TableCell>
                      <TableCell className="tabular text-right">{f.number(r.count)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </div>
      )}
    </>
  );
}
