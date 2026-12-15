/**
 * A customer account statement: period and currency controls, opening and closing balances, the
 * dated entries with a running balance, and today's open invoices with aging. Used on the
 * customer page (staff) and in the customer portal; the API decides whose account it is.
 */
import type {
  CustomerStatementDto,
  StatementEntryDto,
  StatementEntryType,
} from '@linenflow/shared';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { DownloadIcon, ScrollTextIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { dateOnlyAsInstant } from './money';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface Period {
  from?: string;
  to?: string;
  currency?: string;
}

export function StatementView({
  path,
  queryKey,
  linkFor,
}: {
  /** The statement endpoint; the PDF is served at the same path with `.pdf`. */
  path: string;
  queryKey: readonly unknown[];
  /** Where an entry's document opens, if anywhere. */
  linkFor?: (type: StatementEntryType, documentId: string) => string | null;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const [period, setPeriod] = React.useState<Period>({});
  const query = Object.fromEntries(
    Object.entries(period).filter((e): e is [string, string] => !!e[1]),
  );
  const statement = useQuery({
    queryKey: [...queryKey, query],
    queryFn: () => api<CustomerStatementDto>(path, { query }),
    placeholderData: keepPreviousData,
  });
  const pdf = useMutation({
    mutationFn: (st: CustomerStatementDto) =>
      download(
        `${path}.pdf`,
        { from: st.from, to: st.to, currency: st.currency },
        `statement-${st.customer.code}-${st.currency}-${st.to}.pdf`,
      ),
    onError: (err) => showApiError(err),
  });

  if (statement.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label={t('common.loading')}>
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }
  if (statement.isError && !statement.data) {
    return (
      <ErrorState
        error={statement.error}
        onRetry={() => void statement.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  }
  const st = statement.data;
  const m = (v: string) => f.money(v, st.currency);
  const d = (v: string | null) => f.date(dateOnlyAsInstant(v));
  const setDate = (key: 'from' | 'to', value: string) => {
    if (value === '' || DATE_RE.test(value))
      setPeriod((p) => ({ ...p, [key]: value || undefined }));
  };

  const summary = [
    { key: 'opening', label: t('statements.openingBalance'), value: st.openingBalance },
    { key: 'debits', label: t('statements.totalDebits'), value: st.totalDebits },
    { key: 'credits', label: t('statements.totalCredits'), value: st.totalCredits },
    {
      key: 'closing',
      label: t('statements.closingBalance'),
      value: st.closingBalance,
      strong: true,
    },
  ];
  const aging: { key: keyof CustomerStatementDto['aging']; label: string }[] = [
    { key: 'current', label: t('portal.balance.aging.current') },
    { key: 'days1to30', label: t('portal.balance.aging.days1to30') },
    { key: 'days31to60', label: t('portal.balance.aging.days31to60') },
    { key: 'days61to90', label: t('portal.balance.aging.days61to90') },
    { key: 'over90', label: t('portal.balance.aging.over90') },
  ];

  const details = (e: StatementEntryDto) =>
    [
      e.relatedNumber ? t('statements.against', { number: e.relatedNumber }) : null,
      e.type === 'INVOICE' && e.dueDate ? t('statements.due', { date: d(e.dueDate) }) : null,
      e.method ? t(`paymentMethod.${e.method}`) : null,
      e.reference,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="grid gap-4" aria-busy={statement.isFetching}>
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div className="grid gap-1.5">
            <Label htmlFor="statement-from">{t('statements.from')}</Label>
            <Input
              id="statement-from"
              type="date"
              className="w-40"
              value={period.from ?? st.from}
              max={st.to}
              onChange={(e) => setDate('from', e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="statement-to">{t('statements.to')}</Label>
            <Input
              id="statement-to"
              type="date"
              className="w-40"
              value={period.to ?? st.to}
              min={st.from}
              max={st.asOf}
              onChange={(e) => setDate('to', e.target.value)}
            />
          </div>
          {st.currencies.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="statement-currency">{t('statements.currency')}</Label>
              <Select
                value={st.currency}
                onValueChange={(currency) => setPeriod((p) => ({ ...p, currency }))}
              >
                <SelectTrigger id="statement-currency" className="w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {st.currencies.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Button
            variant="outline"
            className="ml-auto"
            loading={pdf.isPending}
            onClick={() => pdf.mutate(st)}
          >
            <DownloadIcon /> {t('statements.downloadPdf')}
          </Button>
        </CardContent>
      </Card>
      {statement.isError && (
        <ErrorState error={statement.error} onRetry={() => void statement.refetch()} />
      )}

      <section
        aria-label={t('statements.summary')}
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        {summary.map((s) => (
          <Card key={s.key}>
            <CardContent className="px-4 py-3">
              <p className="text-muted-foreground text-xs">{s.label}</p>
              <p className={cn('tabular mt-0.5 text-lg', s.strong ? 'font-bold' : 'font-semibold')}>
                {m(s.value)}
              </p>
            </CardContent>
          </Card>
        ))}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>{t('statements.entriesTitle')}</CardTitle>
          <CardDescription>
            {t('statements.period', { from: d(st.from), to: d(st.to), currency: st.currency })}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {st.entries.length === 0 ? (
            <EmptyState
              icon={ScrollTextIcon}
              title={t('statements.noEntries')}
              description={t('statements.noEntriesDescription', {
                balance: m(st.closingBalance),
              })}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('statements.date')}</TableHead>
                  <TableHead>{t('statements.document')}</TableHead>
                  <TableHead>{t('statements.details')}</TableHead>
                  <TableHead className="text-right">{t('statements.debit')}</TableHead>
                  <TableHead className="text-right">{t('statements.credit')}</TableHead>
                  <TableHead className="text-right">{t('statements.balance')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className="text-muted-foreground">
                  <TableCell>{d(st.from)}</TableCell>
                  <TableCell colSpan={4}>{t('statements.openingBalance')}</TableCell>
                  <TableCell className="tabular text-right">{m(st.openingBalance)}</TableCell>
                </TableRow>
                {st.entries.map((e) => {
                  const href = linkFor?.(e.type, e.documentId) ?? null;
                  return (
                    <TableRow key={`${e.type}-${e.documentId}`}>
                      <TableCell className="whitespace-nowrap">{d(e.date)}</TableCell>
                      <TableCell>
                        <span className="block text-sm">{t(`statements.entry.${e.type}`)}</span>
                        {href ? (
                          <Link
                            to={href}
                            className="font-mono text-xs underline-offset-4 hover:underline"
                          >
                            {e.number}
                          </Link>
                        ) : (
                          <span className="font-mono text-xs">{e.number}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">{details(e)}</TableCell>
                      <TableCell className="tabular text-right">
                        {Number(e.debit) ? m(e.debit) : ''}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {Number(e.credit) ? m(e.credit) : ''}
                      </TableCell>
                      <TableCell className="tabular text-right font-medium">
                        {m(e.balance)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>{d(st.to)}</TableCell>
                  <TableCell colSpan={2}>{t('statements.closingBalance')}</TableCell>
                  <TableCell className="tabular text-right">{m(st.totalDebits)}</TableCell>
                  <TableCell className="tabular text-right">{m(st.totalCredits)}</TableCell>
                  <TableCell className="tabular text-right font-bold">
                    {m(st.closingBalance)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('statements.openInvoices', { date: d(st.asOf) })}</CardTitle>
          <CardDescription>{t('statements.openInvoicesHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {aging.map((a) => (
              <div key={a.key} className="bg-muted/40 rounded-lg px-3 py-2">
                <dt className="text-muted-foreground text-xs">{a.label}</dt>
                <dd
                  className={cn(
                    'tabular font-semibold',
                    a.key !== 'current' && Number(st.aging[a.key]) > 0 && 'text-destructive',
                  )}
                >
                  {m(st.aging[a.key])}
                </dd>
              </div>
            ))}
          </dl>
          {st.openInvoices.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('statements.invoice')}</TableHead>
                  <TableHead>{t('statements.issued')}</TableHead>
                  <TableHead>{t('statements.dueDate')}</TableHead>
                  <TableHead className="text-right">{t('statements.daysOverdue')}</TableHead>
                  <TableHead className="text-right">{t('statements.balance')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {st.openInvoices.map((i) => {
                  const href = linkFor?.('INVOICE', i.id) ?? null;
                  return (
                    <TableRow key={i.id}>
                      <TableCell className="font-mono text-xs">
                        {href ? (
                          <Link to={href} className="underline-offset-4 hover:underline">
                            {i.invoiceNumber}
                          </Link>
                        ) : (
                          i.invoiceNumber
                        )}
                      </TableCell>
                      <TableCell>{d(i.issueDate)}</TableCell>
                      <TableCell>{d(i.dueDate)}</TableCell>
                      <TableCell
                        className={cn(
                          'tabular text-right',
                          i.daysOverdue > 0 && 'text-destructive',
                        )}
                      >
                        {i.daysOverdue > 0 ? i.daysOverdue : '—'}
                      </TableCell>
                      <TableCell className="tabular text-right">{m(i.balance)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <p className="text-muted-foreground text-sm">{t('statements.noOpenInvoices')}</p>
          )}
          {Number(st.unapplied) > 0 && (
            <p className="text-sm">{t('statements.unapplied', { amount: m(st.unapplied) })}</p>
          )}
          <p className="text-muted-foreground text-xs">{t('statements.explanation')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
