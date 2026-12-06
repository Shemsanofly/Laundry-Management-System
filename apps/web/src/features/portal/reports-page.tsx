import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2Icon,
  ClipboardListIcon,
  PackageIcon,
  ScaleIcon,
  TimerIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { CardsSkeleton, PdfButton, StatCard } from './portal-ui';
import { currentMonth, portalKeys } from './queries';
import type { PortalMonthlyReportDto } from './types';

/** The customer's monthly service report: volumes, linen accountability, punctuality, billing. */
export function PortalReportsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { session } = useAuth();
  const thisMonth = currentMonth(session?.tenant.settings.timezone ?? 'Africa/Dar_es_Salaam');
  const [month, setMonth] = React.useState(thisMonth);
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const query = useQuery({
    queryKey: portalKeys.report(month),
    queryFn: () => api<PortalMonthlyReportDto>('/portal/reports/monthly', { query: { month } }),
    enabled: valid,
  });
  const r = query.data;
  const pct = (v: string | null) => (v === null ? '—' : `${v}%`);

  return (
    <>
      <PageHeader
        title={t('portal.reports.title')}
        description={t('portal.reports.description')}
        actions={
          <div className="flex items-end gap-2">
            <div className="grid gap-1">
              <Label htmlFor="report-month" className="text-xs">
                {t('portal.reports.month')}
              </Label>
              <Input
                id="report-month"
                type="month"
                max={thisMonth}
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-40"
              />
            </div>
            {valid && (
              <PdfButton
                path="/portal/reports/monthly.pdf"
                query={{ month }}
                fallbackName={`report-${month}.pdf`}
                size="default"
              />
            )}
          </div>
        }
      />
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : !r ? (
        <CardsSkeleton count={8} />
      ) : (
        <div className="grid gap-6">
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label={t('portal.reports.orders')}
              value={f.number(r.orders)}
              icon={ClipboardListIcon}
            />
            <StatCard
              label={t('portal.reports.ordersDelivered')}
              value={f.number(r.ordersDelivered)}
              icon={CheckCircle2Icon}
            />
            <StatCard
              label={t('portal.reports.piecesCollected')}
              value={f.number(r.piecesCollected)}
              icon={PackageIcon}
            />
            <StatCard
              label={t('portal.reports.weight')}
              value={`${r.weightKg} kg`}
              icon={ScaleIcon}
            />
          </section>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t('portal.reports.quality')}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm">
                <Row
                  label={t('portal.reports.piecesDelivered')}
                  value={f.number(r.piecesDelivered)}
                />
                <Row
                  label={t('portal.reports.lost')}
                  value={f.number(r.lostOrDamagedPieces)}
                  icon={r.lostOrDamagedPieces ? TriangleAlertIcon : undefined}
                />
                <Row
                  label={t('portal.reports.lossRate')}
                  value={pct(r.lossRatePct)}
                  hint={
                    r.contractMaxLossRatePct
                      ? t('portal.reports.agreedMax', { value: `${r.contractMaxLossRatePct}%` })
                      : undefined
                  }
                />
                <Row
                  label={t('portal.reports.onTime')}
                  value={pct(r.onTimeRatePct)}
                  icon={TimerIcon}
                  hint={
                    r.contractTurnaroundHours
                      ? t('portal.reports.agreedTurnaround', { count: r.contractTurnaroundHours })
                      : undefined
                  }
                />
                <Row label={t('portal.reports.complaints')} value={f.number(r.complaints)} />
                <div className="border-t pt-3">
                  <p className="text-muted-foreground mb-2 text-xs">
                    {t('portal.reports.discrepancies')}
                  </p>
                  {r.discrepancies.length === 0 ? (
                    <p className="text-muted-foreground">{t('portal.reports.noDiscrepancies')}</p>
                  ) : (
                    r.discrepancies.map((d) => (
                      <Row
                        key={d.type}
                        label={t(`discrepancyType.${d.type}`)}
                        value={f.number(d.quantity)}
                      />
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
            {r.billing && (
              <Card>
                <CardHeader>
                  <CardTitle>{t('portal.reports.billing')}</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 text-sm">
                  <Row label={t('portal.reports.invoices')} value={f.number(r.billing.invoices)} />
                  <Row
                    label={t('portal.reports.invoiced')}
                    value={f.money(r.billing.invoiced, r.billing.currency)}
                  />
                  <Row
                    label={t('portal.reports.paid')}
                    value={f.money(r.billing.paid, r.billing.currency)}
                  />
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Row({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-muted-foreground flex items-center gap-1.5">
        {Icon && <Icon className="size-3.5" />}
        {label}
        {hint && <span className="text-xs">({hint})</span>}
      </span>
      <span className="tabular font-medium">{value}</span>
    </div>
  );
}
