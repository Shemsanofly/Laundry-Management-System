import type { BatchDetailDto } from '@linenflow/shared';
import {
  ArrowLeftIcon,
  BeakerIcon,
  CheckIcon,
  PlayIcon,
  ReceiptIcon,
  XCircleIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { useFeature } from '@/features/auth/use-subscription';
import { PrintPdfButton } from '@/features/scanning/print-button';
import { OrderStatusBadge } from '@/features/ops/badges';
import { BasisBadge } from '@/features/reports/costing-views';
import { useFormatters } from '@/hooks/use-formatters';
import { BatchStatusBadge, StageBadge } from './badges';
import {
  CancelBatchDialog,
  CompleteBatchDialog,
  ConsumptionDialog,
  StartBatchDialog,
} from './batch-dialogs';
import { Fact } from './common';
import { useBatch } from './queries';
import { minutesSince, useDuration, useNow } from './utils';

type Panel = 'start' | 'complete' | 'cancel' | 'consume' | null;
/** Consumption may be recorded up to this long after a batch completes (server rule). */
const CONSUMPTION_WINDOW_MS = 48 * 3_600_000;

export function BatchDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const batch = useBatch(id);
  if (batch.isError)
    return (
      <>
        <BackLink />
        <ErrorState
          error={batch.error}
          onRetry={() => void batch.refetch()}
          className="bg-card rounded-xl border"
        />
      </>
    );
  if (!batch.data)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label={t('common.loading')}>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  return <BatchDetail batch={batch.data} />;
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 mb-3">
      <Link to="/production">
        <ArrowLeftIcon /> {t('production.batch.back')}
      </Link>
    </Button>
  );
}

function BatchDetail({ batch: b }: { batch: BatchDetailDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const costingInPlan = useFeature('advancedReports');
  const duration = useDuration();
  const now = useNow();
  const [panel, setPanel] = React.useState<Panel>(null);

  const canEdit = can('production.edit');
  const canCancel =
    canEdit && (b.status === 'PLANNED' || (b.status === 'RUNNING' && can('production.approve')));
  const canConsume =
    canEdit &&
    can('inventory.view') &&
    (b.status === 'RUNNING' ||
      (b.status === 'COMPLETED' &&
        b.completedAt != null &&
        now - new Date(b.completedAt).getTime() < CONSUMPTION_WINDOW_MS));
  const elapsed = b.status === 'RUNNING' ? minutesSince(b.startedAt, now) : b.durationMinutes;

  return (
    <>
      <BackLink />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {b.batchNumber}
            <StageBadge stage={b.stage} />
            <BatchStatusBadge status={b.status} delayed={b.isDelayed} />
            {b.isRewash && (
              <span className="text-muted-foreground text-sm font-normal">
                {t('production.rewash')}
              </span>
            )}
          </span>
        }
        description={t('production.batch.subtitle', {
          branch: b.branch.name,
          orders: b.orderCount,
        })}
        actions={
          <>
            {canEdit && b.status === 'PLANNED' && (
              <Button size="lg" onClick={() => setPanel('start')}>
                <PlayIcon /> {t('production.batch.start')}
              </Button>
            )}
            {canEdit && b.status === 'RUNNING' && (
              <Button size="lg" onClick={() => setPanel('complete')}>
                <CheckIcon /> {t('production.batch.complete')}
              </Button>
            )}
            <PrintPdfButton
              path={`/batches/${b.id}/label.pdf`}
              fileName={`${b.batchNumber}.pdf`}
              size="lg"
            >
              {t('scanning.printBatchLabel')}
            </PrintPdfButton>
            {canConsume && (
              <Button size="lg" variant="outline" onClick={() => setPanel('consume')}>
                <BeakerIcon /> {t('production.batch.recordChemicals')}
              </Button>
            )}
            {canCancel && (
              <Button
                size="lg"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setPanel('cancel')}
              >
                <XCircleIcon /> {t('production.batch.cancel')}
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="grid content-start gap-5">
          <Card>
            <CardHeader>
              <CardTitle>{t('production.batch.details')}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Fact label={t('production.fields.machine')}>
                  {b.machine ? (
                    can('machines.view') ? (
                      <Link to={`/machines/${b.machine.id}`} className="hover:underline">
                        {b.machine.code} · {b.machine.name}
                      </Link>
                    ) : (
                      `${b.machine.code} · ${b.machine.name}`
                    )
                  ) : (
                    t('production.batch.noMachine')
                  )}
                </Fact>
                <Fact label={t('production.fields.operator')}>
                  {b.operator?.name ?? t('production.noOperator')}
                </Fact>
                <Fact label={t('production.fields.programme')}>{b.programme ?? '—'}</Fact>
                <Fact label={t('production.fields.weightKg')}>
                  {b.weightKg ? t('production.kg', { value: f.number(Number(b.weightKg)) }) : '—'}
                  {b.loadFactor && (
                    <span className="text-muted-foreground ml-1 text-xs font-normal">
                      {t('production.loadFactor', {
                        percent: Math.round(Number(b.loadFactor) * 100),
                      })}
                    </span>
                  )}
                </Fact>
                <Fact label={t('production.batch.expected')}>{duration(b.expectedMinutes)}</Fact>
                <Fact
                  label={
                    b.status === 'RUNNING'
                      ? t('production.batch.elapsed')
                      : t('production.batch.duration')
                  }
                >
                  {duration(elapsed)}
                </Fact>
              </dl>
              {b.notes && (
                <p className="text-muted-foreground mt-4 whitespace-pre-line text-sm">{b.notes}</p>
              )}
            </CardContent>
          </Card>

          <Card className="gap-0 p-0">
            <CardHeader className="py-4">
              <CardTitle>{t('production.batch.orders')}</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">{t('production.fields.order')}</TableHead>
                    <TableHead>{t('production.fields.status')}</TableHead>
                    <TableHead className="text-right">{t('production.fields.weightKg')}</TableHead>
                    <TableHead className="pr-6 text-right">
                      {t('production.fields.pieces')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {b.orders.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell className="pl-6">
                        <Link to={`/orders/${o.id}`} className="font-medium hover:underline">
                          {o.orderNumber}
                        </Link>
                        <span className="text-muted-foreground block text-xs">
                          {o.customer.name}
                        </span>
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge status={o.status} />
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {o.weightKg ? f.number(Number(o.weightKg)) : '—'}
                      </TableCell>
                      <TableCell className="tabular pr-6 text-right">
                        {o.pieces != null ? f.number(o.pieces) : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>

          <Card>
            <CardHeader className="flex-row items-start justify-between gap-2">
              <div>
                <CardTitle>{t('production.batch.chemicals')}</CardTitle>
                <CardDescription>{t('production.batch.chemicalsDescription')}</CardDescription>
              </div>
              <BasisBadge basis="MEASURED" />
            </CardHeader>
            <CardContent>
              {b.consumption.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('production.batch.noChemicals')}</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {b.consumption.map((c) => (
                    <li key={c.movementId} className="flex justify-between gap-3 px-3 py-2 text-sm">
                      <span>
                        {c.item.name}
                        <span className="text-muted-foreground ml-1.5 text-xs">
                          {t('production.batch.consumed', {
                            quantity: Number(c.quantity).toLocaleString(),
                            unit: t(`costing.stockUnit.${c.item.unit}`, {
                              defaultValue: c.item.unit,
                            }),
                            cost: f.money(c.unitCost, 'TZS'),
                          })}
                        </span>
                      </span>
                      <span className="tabular">{f.money(c.totalCost, 'TZS')}</span>
                    </li>
                  ))}
                  <li className="flex justify-between gap-3 px-3 py-2 text-sm font-medium">
                    <span>{t('production.batch.chemicalCost')}</span>
                    <span className="tabular">{f.money(b.chemicalCost, 'TZS')}</span>
                  </li>
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-5">
          <Card>
            <CardHeader>
              <CardTitle>{t('production.batch.meters')}</CardTitle>
              <CardDescription>{t('production.batch.metersDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4">
                <Fact label={t('production.fields.energyKwh')}>
                  {b.energyKwh
                    ? `${f.number(Number(b.energyKwh))} kWh`
                    : t('production.batch.notRead')}
                </Fact>
                <Fact label={t('production.fields.waterLitres')}>
                  {b.waterLitres
                    ? `${f.number(Number(b.waterLitres))} L`
                    : t('production.batch.notRead')}
                </Fact>
              </dl>
              {can('reports.view') && costingInPlan && b.status === 'COMPLETED' && (
                <Button asChild variant="link" className="mt-3 h-auto px-0">
                  <Link to="/reports?report=batch-costs">
                    <ReceiptIcon /> {t('production.batch.viewCosts')}
                  </Link>
                </Button>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('production.batch.timeline')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="grid gap-3 text-sm">
                <TimelineItem
                  label={t('production.batch.planned')}
                  at={b.createdAt}
                  by={b.createdBy?.name}
                />
                {b.plannedStartAt && (
                  <TimelineItem label={t('production.batch.plannedStart')} at={b.plannedStartAt} />
                )}
                {b.startedAt && (
                  <TimelineItem
                    label={t('production.batch.started')}
                    at={b.startedAt}
                    by={b.startedBy?.name}
                  />
                )}
                {b.completedAt && b.status === 'COMPLETED' && (
                  <TimelineItem
                    label={t('production.batch.completed')}
                    at={b.completedAt}
                    by={b.completedBy?.name}
                  />
                )}
                {b.status === 'CANCELLED' && (
                  <TimelineItem
                    label={t('production.batch.cancelled')}
                    note={t('production.batch.cancelledNote')}
                  />
                )}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>

      <StartBatchDialog batch={b} open={panel === 'start'} onClose={() => setPanel(null)} />
      <CompleteBatchDialog batch={b} open={panel === 'complete'} onClose={() => setPanel(null)} />
      <CancelBatchDialog batch={b} open={panel === 'cancel'} onClose={() => setPanel(null)} />
      <ConsumptionDialog batch={b} open={panel === 'consume'} onClose={() => setPanel(null)} />
    </>
  );
}

function TimelineItem({
  label,
  at,
  by,
  note,
}: {
  label: string;
  at?: string;
  by?: string;
  note?: string;
}) {
  const f = useFormatters();
  return (
    <li className="border-primary/40 border-l-2 pl-3">
      <p className="font-medium">{label}</p>
      <p className="text-muted-foreground text-xs">
        {at ? f.dateTime(at) : note}
        {by && ` · ${by}`}
      </p>
    </li>
  );
}
