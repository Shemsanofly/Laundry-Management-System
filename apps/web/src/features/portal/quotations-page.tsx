import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, FileTextIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { dateOnlyAsInstant } from '@/features/finance/money';
import {
  AcceptDialog,
  QuotationLinesTable,
  QuotationTotals,
} from '@/features/finance/quotations-page';
import { ReasonDialog } from '@/features/finance/reason-dialog';
import { QuotationStatusBadge } from '@/features/ops/badges';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';
import { PdfButton } from './portal-ui';
import { portalKeys } from './queries';
import type { PortalQuotationDto } from './types';

/** Quotations the laundry sent this customer; open ones can be accepted or declined here. */
export function PortalQuotationsPage() {
  const { t } = useTranslation();
  const [page, setPage] = React.useState(1);
  const query = useQuery({
    queryKey: [...portalKeys.quotations, { page }],
    queryFn: () =>
      api<Paginated<PortalQuotationDto>>('/portal/quotations', {
        query: { page, pageSize: 10 },
      }),
    placeholderData: (prev) => prev,
  });
  const meta = query.data?.meta;

  return (
    <>
      <PageHeader
        title={t('portal.quotations.title')}
        description={t('portal.quotations.description')}
      />
      {query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : !query.data ? (
        <div className="grid gap-4">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : query.data.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileTextIcon}
            title={t('portal.quotations.empty')}
            description={t('portal.quotations.emptyDescription')}
          />
        </Card>
      ) : (
        <div className="grid gap-4">
          {query.data.data.map((q) => (
            <QuotationCard key={q.id} q={q} />
          ))}
          {meta && meta.totalPages > 1 && (
            <div className="text-muted-foreground flex items-center justify-end gap-1 text-sm">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('table.previous')}
                disabled={meta.page <= 1}
                onClick={() => setPage(meta.page - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="tabular px-1">
                {meta.page} / {meta.totalPages}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('table.next')}
                disabled={meta.page >= meta.totalPages}
                onClick={() => setPage(meta.page + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function QuotationCard({ q }: { q: PortalQuotationDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [acceptOpen, setAcceptOpen] = React.useState(false);
  const [declineOpen, setDeclineOpen] = React.useState(false);
  const open = q.status === 'SENT' && !q.expired;
  const canAnswer = open && can('portal.approve');
  const headingId = `quotation-${q.id}`;
  const done = () => void qc.invalidateQueries({ queryKey: portalKeys.quotations });

  return (
    <article aria-labelledby={headingId}>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <CardTitle id={headingId} className="flex flex-wrap items-center gap-2">
              {q.title}
              <QuotationStatusBadge status={q.status} expired={q.expired} />
            </CardTitle>
            <p className="text-muted-foreground text-sm">
              {t('portal.quotations.meta', {
                number: q.quotationNumber,
                date: f.date(dateOnlyAsInstant(q.issueDate)),
                validUntil: f.date(dateOnlyAsInstant(q.validUntil)),
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <PdfButton
              path={`/portal/quotations/${q.id}/pdf`}
              fallbackName={`${q.quotationNumber}.pdf`}
            />
            {canAnswer && (
              <>
                <Button size="sm" onClick={() => setAcceptOpen(true)}>
                  <CheckIcon /> {t('portal.quotations.accept')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDeclineOpen(true)}>
                  <XIcon /> {t('portal.quotations.decline')}
                </Button>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid gap-4">
          {open && !can('portal.approve') && (
            <p className="text-muted-foreground text-sm">{t('portal.quotations.noApproval')}</p>
          )}
          {q.status === 'SENT' && q.expired && (
            <p className="text-muted-foreground text-sm">{t('portal.quotations.expiredHint')}</p>
          )}
          {q.respondedAt && (
            <p className="text-sm">
              {t(
                q.status === 'DECLINED'
                  ? 'portal.quotations.declinedOn'
                  : 'portal.quotations.acceptedOn',
                { date: f.dateTime(q.respondedAt) },
              )}
              {q.responseNote && <span className="text-muted-foreground"> — {q.responseNote}</span>}
            </p>
          )}
          <QuotationLinesTable lines={q.lines} currency={q.currency} />
          <QuotationTotals {...q} />
          {q.notes && <p className="whitespace-pre-line text-sm">{q.notes}</p>}
          <p className="text-muted-foreground text-xs">{t('quotations.disclaimer')}</p>
        </CardContent>
        <AcceptDialog
          open={acceptOpen}
          onOpenChange={setAcceptOpen}
          number={q.quotationNumber}
          title={t('portal.quotations.acceptTitle', { number: q.quotationNumber })}
          noteHint={t('portal.quotations.acceptNoteHint')}
          confirmLabel={t('portal.quotations.acceptConfirm')}
          description={t('portal.quotations.acceptDescription', {
            total: f.money(q.total, q.currency),
          })}
          onConfirm={async (note) => {
            await api(`/portal/quotations/${q.id}/accept`, { method: 'POST', body: { note } });
            done();
            toast.success(t('portal.quotations.accepted'));
          }}
        />
        <ReasonDialog
          open={declineOpen}
          onOpenChange={setDeclineOpen}
          title={t('portal.quotations.declineTitle', { number: q.quotationNumber })}
          description={t('portal.quotations.declineDescription')}
          label={t('quotations.declineReason')}
          confirmLabel={t('portal.quotations.decline')}
          onConfirm={async (reason) => {
            await api(`/portal/quotations/${q.id}/decline`, { method: 'POST', body: { reason } });
            done();
            toast.success(t('portal.quotations.declined'));
          }}
        />
      </Card>
    </article>
  );
}
