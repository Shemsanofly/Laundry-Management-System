import { useQuery } from '@tanstack/react-query';
import { FileSignatureIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { Facts } from './portal-ui';
import { portalKeys } from './queries';
import type { PortalAgreementDto } from './types';

/** The customer's service agreements and the prices agreed in them. */
export function PortalAgreementsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const query = useQuery({
    queryKey: portalKeys.agreements,
    queryFn: () => api<PortalAgreementDto[]>('/portal/agreements'),
  });

  return (
    <>
      <PageHeader
        title={t('portal.agreements.title')}
        description={t('portal.agreements.description')}
      />
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : !query.data ? (
        <Skeleton className="h-72 w-full rounded-xl" />
      ) : query.data.length === 0 ? (
        <EmptyState
          icon={FileSignatureIcon}
          title={t('portal.agreements.empty')}
          description={t('portal.agreements.emptyDescription')}
          className="bg-card rounded-xl border"
        />
      ) : (
        <div className="grid gap-6">
          {query.data.map((a) => (
            <Card key={a.id}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {a.title}
                  <Badge variant={a.status === 'ACTIVE' ? 'success' : 'secondary'}>
                    {t(`contractStatus.${a.status}`)}
                  </Badge>
                </CardTitle>
                <p className="text-muted-foreground tabular text-sm">{a.reference}</p>
              </CardHeader>
              <CardContent className="grid gap-5">
                <Facts
                  items={[
                    {
                      label: t('portal.agreements.period'),
                      value: a.endDate
                        ? `${f.date(a.startDate)} – ${f.date(a.endDate)}`
                        : t('portal.agreements.from', { date: f.date(a.startDate) }),
                    },
                    {
                      label: t('portal.agreements.turnaround'),
                      value: t('portal.agreements.hours', { count: a.turnaroundHours }),
                    },
                    { label: t('portal.agreements.maxLoss'), value: `${a.maxLossRatePct}%` },
                    {
                      label: t('portal.agreements.minimum'),
                      value:
                        a.minimumMonthlyValue && a.priceList
                          ? f.money(a.minimumMonthlyValue, a.priceList.currency)
                          : '—',
                    },
                  ]}
                />
                {a.notes && <p className="text-muted-foreground text-sm">{a.notes}</p>}
                {a.priceList && (
                  <div className="overflow-x-auto rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('portal.agreements.item')}</TableHead>
                          <TableHead>{t('portal.agreements.service')}</TableHead>
                          <TableHead className="text-right">
                            {t('portal.agreements.price')}
                          </TableHead>
                          <TableHead className="text-right">
                            {t('portal.agreements.express')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {a.priceList.items.map((i) => (
                          <TableRow key={`${i.service}-${i.linenCategory}-${i.unit}`}>
                            <TableCell className="font-medium">{i.linenCategory}</TableCell>
                            <TableCell className="text-muted-foreground">{i.service}</TableCell>
                            <TableCell className="tabular text-right">
                              {f.money(i.unitPrice, a.priceList!.currency)}
                              <span className="text-muted-foreground text-xs">
                                {' · '}
                                {t(`pricingUnit.${i.unit}`)}
                              </span>
                            </TableCell>
                            <TableCell className="tabular text-right">
                              +{i.expressSurchargePct}%
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
