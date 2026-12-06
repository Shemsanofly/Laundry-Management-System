import type { InspectionDto } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, CheckCircle2Icon, CheckIcon, XCircleIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { OrderStatusBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { InspectionResultBadge } from './badges';
import { Fact } from './common';
import { AddPhotoButton } from './photo-upload';
import { invalidateProduction, prodKeys } from './queries';
import { showProductionError } from './utils';

function BackLink() {
  const { t } = useTranslation();
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 mb-3">
      <Link to="/quality">
        <ArrowLeftIcon /> {t('quality.back')}
      </Link>
    </Button>
  );
}

export function InspectionDetailPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: prodKeys.inspection(id),
    queryFn: ({ signal }) => api<InspectionDto>(`/inspections/${id}`, { signal }),
  });
  if (q.isError)
    return (
      <>
        <BackLink />
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          className="bg-card rounded-xl border"
        />
      </>
    );
  if (!q.data)
    return (
      <>
        <BackLink />
        <Skeleton className="mb-6 h-10 w-72" />
        <Skeleton className="h-64" />
      </>
    );
  return <InspectionDetail inspection={q.data} />;
}

function InspectionDetail({ inspection: i }: { inspection: InspectionDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();

  const approve = useMutation({
    mutationFn: () => api<InspectionDto>(`/inspections/${i.id}/approve`, { method: 'POST' }),
    onSuccess: (next) => {
      qc.setQueryData(prodKeys.inspection(next.id), next);
      invalidateProduction(qc);
      toast.success(t('quality.approvedToast', { order: next.order.orderNumber }));
    },
    onError: (err) => showProductionError(err, t, qc),
  });

  return (
    <>
      <BackLink />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('quality.inspectionOf', { order: i.order.orderNumber })}
            <InspectionResultBadge result={i.result} awaitingApproval={i.awaitingApproval} />
          </span>
        }
        description={t('quality.subtitle', {
          customer: i.order.customer.name,
          date: f.dateTime(i.createdAt),
          inspector: i.inspector?.name ?? '—',
        })}
        actions={
          <>
            {i.awaitingApproval && can('quality.approve') && (
              <Button
                size="lg"
                onClick={() =>
                  confirm({
                    title: t('quality.approveTitle', { order: i.order.orderNumber }),
                    description: t('quality.approveDescription'),
                    confirmLabel: t('quality.approve'),
                    onConfirm: () => approve.mutateAsync(),
                  })
                }
              >
                <CheckIcon /> {t('quality.approve')}
              </Button>
            )}
            {can('quality.create') && <AddPhotoButton inspection={i} />}
          </>
        }
      />
      {i.awaitingApproval && !can('quality.approve') && (
        <p role="status" className="bg-muted/50 mb-5 rounded-lg border p-3 text-sm">
          {t('quality.awaitingNote')}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="grid content-start gap-5">
          <Card>
            <CardHeader>
              <CardTitle>{t('quality.checklist.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {i.checklist.map((c) => (
                  <li key={c.key} className="flex items-start gap-3 py-2.5">
                    {c.passed ? (
                      <CheckCircle2Icon
                        className="text-success mt-0.5 size-4 shrink-0"
                        aria-hidden
                      />
                    ) : (
                      <XCircleIcon
                        className="text-destructive mt-0.5 size-4 shrink-0"
                        aria-hidden
                      />
                    )}
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-medium">
                        {t(`quality.checklist.${c.key}`)}
                        <span className="text-muted-foreground ml-2 font-normal">
                          {c.passed ? t('quality.checklist.pass') : t('quality.checklist.fail')}
                        </span>
                      </p>
                      {c.note && <p className="text-muted-foreground text-xs">{c.note}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('quality.photos.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              {i.photos.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('quality.photos.none')}</p>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {i.photos.map((p) => (
                    <li key={p.id}>
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="focus-visible:ring-ring/50 block overflow-hidden rounded-md border focus-visible:outline-none focus-visible:ring-[3px]"
                      >
                        <img
                          src={p.url}
                          alt={t('quality.photos.alt', { name: p.fileName })}
                          loading="lazy"
                          className="aspect-square w-full object-cover"
                        />
                      </a>
                      <p className="text-muted-foreground mt-1 truncate text-xs">{p.fileName}</p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-5">
          <Card>
            <CardHeader>
              <CardTitle>{t('quality.summary')}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4">
                <Fact className="col-span-2" label={t('production.fields.order')}>
                  <span className="flex flex-wrap items-center gap-2">
                    {can('orders.view') ? (
                      <Link to={`/orders/${i.order.id}`} className="hover:underline">
                        {i.order.orderNumber}
                      </Link>
                    ) : (
                      i.order.orderNumber
                    )}
                    <OrderStatusBadge status={i.order.status} />
                  </span>
                </Fact>
                <Fact label={t('quality.fields.piecesInspected')}>
                  {i.piecesInspected == null ? '—' : f.number(i.piecesInspected)}
                  {i.countMatches != null && (
                    <span
                      className={
                        i.countMatches
                          ? 'text-muted-foreground block text-xs font-normal'
                          : 'text-destructive block text-xs font-normal'
                      }
                    >
                      {i.countMatches ? t('quality.countMatches') : t('quality.countMismatch')}
                    </span>
                  )}
                </Fact>
                <Fact label={t('quality.fields.rewashPieces')}>{f.number(i.rewashPieces)}</Fact>
                <Fact label={t('quality.fields.stainedPieces')}>{f.number(i.stainedPieces)}</Fact>
                <Fact label={t('quality.fields.damagedPieces')}>{f.number(i.damagedPieces)}</Fact>
                <Fact label={t('quality.fields.inspector')}>{i.inspector?.name ?? '—'}</Fact>
                <Fact label={t('quality.fields.approvedBy')}>
                  {i.approvedAt ? (
                    <>
                      {i.approvedBy?.name ?? '—'}
                      <span className="text-muted-foreground block text-xs font-normal">
                        {f.dateTime(i.approvedAt)}
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </Fact>
              </dl>
              {i.notes && (
                <p className="text-muted-foreground mt-4 whitespace-pre-line text-sm">{i.notes}</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      {dialog}
    </>
  );
}
