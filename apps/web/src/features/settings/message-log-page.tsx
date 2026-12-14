import {
  CUSTOMER_MESSAGE_EVENTS,
  MESSAGE_CHANNELS,
  OUTBOUND_MESSAGE_STATUSES,
  type OutboundMessageDto,
  type OutboundMessageStatus,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftIcon, InboxIcon, RotateCwIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { messagingKeys } from './messaging-queries';

const ALL = '__all';

const STATUS_VARIANT: Record<
  OutboundMessageStatus,
  'success' | 'destructive' | 'secondary' | 'info' | 'warning'
> = {
  QUEUED: 'info',
  SENDING: 'info',
  SENT: 'success',
  FAILED: 'destructive',
  SKIPPED: 'secondary',
};

function dayBound(value: string, end: boolean): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00'}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Stored reason codes (skips) are translated; provider messages are shown as sent. */
function useErrorText() {
  const { t } = useTranslation();
  return (error: string | null) =>
    error && /^[A-Z_]+$/.test(error)
      ? t(`messaging.skipReasons.${error}`, { defaultValue: error })
      : error;
}

function StatusBadge({ status }: { status: OutboundMessageStatus }) {
  const { t } = useTranslation();
  return <Badge variant={STATUS_VARIANT[status]}>{t(`messaging.statuses.${status}`)}</Badge>;
}

function FilterSelect({
  id,
  label,
  value,
  onChange,
  anyLabel,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  anyLabel: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="sm:w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{anyLabel}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Settings → Messaging → Message log: every SMS / WhatsApp message to customer contacts. */
export function MessageLogPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [status, setStatus] = React.useState(ALL);
  const [channel, setChannel] = React.useState(ALL);
  const [event, setEvent] = React.useState(ALL);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [digits, setDigits] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<OutboundMessageDto | null>(null);
  React.useEffect(() => setPage(1), [status, channel, event, from, to, digits]);

  const recipient = /^\d{2,12}$/.test(digits) ? digits : undefined;
  const filters = {
    status: status === ALL ? undefined : status,
    channel: channel === ALL ? undefined : channel,
    event: event === ALL ? undefined : event,
    from: dayBound(from, false),
    to: dayBound(to, true),
    recipient,
  };
  const query = useQuery({
    queryKey: [...messagingKeys.messages, filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<OutboundMessageDto>>('/messaging/messages', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });
  const retry = useMutation({
    mutationFn: (id: string) =>
      api<OutboundMessageDto>(`/messaging/messages/${id}/retry`, { method: 'POST' }),
    onSuccess: (m) => {
      setSelected(m);
      void qc.invalidateQueries({ queryKey: messagingKeys.messages });
      toast.success(t('messaging.log.retried'));
    },
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<OutboundMessageDto, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        header: t('messaging.log.fields.createdAt'),
        cell: ({ row }) => (
          <span className="tabular text-muted-foreground whitespace-nowrap">
            {f.dateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'recipient',
        header: t('messaging.log.fields.recipient'),
        cell: ({ row: { original: m } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{m.contact?.name ?? m.customer?.name ?? '—'}</div>
            <div className="text-muted-foreground font-mono text-xs">{m.recipient}</div>
          </div>
        ),
      },
      {
        id: 'channel',
        header: t('messaging.log.fields.channel'),
        cell: ({ row }) => (
          <Badge variant="outline">{t(`messaging.channels.${row.original.channel}`)}</Badge>
        ),
      },
      {
        id: 'event',
        header: t('messaging.log.fields.event'),
        cell: ({ row }) =>
          t(`messaging.eventNames.${row.original.event}`, { defaultValue: row.original.event }),
      },
      {
        id: 'status',
        header: t('messaging.log.fields.status'),
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'attempts',
        header: t('messaging.log.fields.attempts'),
        cell: ({ row }) => <span className="tabular">{row.original.attempts}</span>,
      },
    ],
    [t, f],
  );

  const filtersActive =
    status !== ALL || channel !== ALL || event !== ALL || Boolean(from || to || digits);
  const clear = () => {
    setStatus(ALL);
    setChannel(ALL);
    setEvent(ALL);
    setFrom('');
    setTo('');
    setDigits('');
  };

  return (
    <>
      <PageHeader
        title={t('messaging.log.title')}
        description={t('messaging.log.description')}
        actions={
          <Button asChild variant="outline">
            <Link to="/settings?tab=messaging">
              <ArrowLeftIcon /> {t('messaging.log.back')}
            </Link>
          </Button>
        }
      />
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <FilterSelect
          id="msg-status"
          label={t('messaging.log.fields.status')}
          value={status}
          onChange={setStatus}
          anyLabel={t('messaging.log.anyStatus')}
          options={OUTBOUND_MESSAGE_STATUSES.map((s) => ({
            value: s,
            label: t(`messaging.statuses.${s}`),
          }))}
        />
        <FilterSelect
          id="msg-channel"
          label={t('messaging.log.fields.channel')}
          value={channel}
          onChange={setChannel}
          anyLabel={t('messaging.log.anyChannel')}
          options={MESSAGE_CHANNELS.map((c) => ({
            value: c,
            label: t(`messaging.channels.${c}`),
          }))}
        />
        <FilterSelect
          id="msg-event"
          label={t('messaging.log.fields.event')}
          value={event}
          onChange={setEvent}
          anyLabel={t('messaging.log.anyEvent')}
          options={CUSTOMER_MESSAGE_EVENTS.map((e) => ({
            value: e,
            label: t(`messaging.eventNames.${e}`),
          }))}
        />
        <div className="grid gap-1.5">
          <Label htmlFor="msg-from" className="text-muted-foreground text-xs">
            {t('messaging.log.from')}
          </Label>
          <Input
            id="msg-from"
            type="date"
            className="sm:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="msg-to" className="text-muted-foreground text-xs">
            {t('messaging.log.to')}
          </Label>
          <Input
            id="msg-to"
            type="date"
            className="sm:w-40"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="msg-digits" className="text-muted-foreground text-xs">
            {t('messaging.log.lastDigits')}
          </Label>
          <Input
            id="msg-digits"
            inputMode="numeric"
            className="sm:w-36"
            placeholder="678"
            maxLength={12}
            value={digits}
            onChange={(e) => setDigits(e.target.value.replace(/\D/g, ''))}
          />
        </div>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <XIcon /> {t('common.clearFilters')}
          </Button>
        )}
      </div>
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.data}
          loading={query.isFetching}
          getRowId={(m) => m.id}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={setSelected}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('messaging.log.noMatches')}
                description={t('common.tryDifferentFilters')}
              />
            ) : (
              <EmptyState
                icon={InboxIcon}
                title={t('messaging.log.empty')}
                description={t('messaging.log.emptyDescription')}
              />
            )
          }
        />
      )}
      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {t(`messaging.eventNames.${selected.event}`, { defaultValue: selected.event })}
                </SheetTitle>
                <SheetDescription>
                  {t(`messaging.channels.${selected.channel}`)} · {f.dateTime(selected.createdAt)}
                </SheetDescription>
              </SheetHeader>
              <SheetBody>
                <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2.5 text-sm">
                  <dt className="text-muted-foreground">{t('messaging.log.fields.status')}</dt>
                  <dd>
                    <StatusBadge status={selected.status} />
                  </dd>
                  <dt className="text-muted-foreground">{t('messaging.log.fields.recipient')}</dt>
                  <dd>
                    {[selected.contact?.name, selected.customer?.name].filter(Boolean).join(' · ')}
                    <div className="text-muted-foreground font-mono text-xs">
                      {selected.recipient}
                    </div>
                  </dd>
                  <dt className="text-muted-foreground">{t('messaging.log.fields.language')}</dt>
                  <dd>
                    {t(`messaging.languages.${selected.locale}`, { defaultValue: selected.locale })}
                  </dd>
                  <dt className="text-muted-foreground">{t('messaging.log.fields.attempts')}</dt>
                  <dd className="tabular">{selected.attempts}</dd>
                  {selected.sentAt && (
                    <>
                      <dt className="text-muted-foreground">{t('messaging.log.fields.sentAt')}</dt>
                      <dd>{f.dateTime(selected.sentAt)}</dd>
                    </>
                  )}
                  {selected.nextAttemptAt && (
                    <>
                      <dt className="text-muted-foreground">
                        {t('messaging.log.fields.nextAttemptAt')}
                      </dt>
                      <dd>{f.dateTime(selected.nextAttemptAt)}</dd>
                    </>
                  )}
                  {selected.provider && (
                    <>
                      <dt className="text-muted-foreground">
                        {t('messaging.log.fields.provider')}
                      </dt>
                      <dd>
                        {t(`integrations.providers.${selected.provider}`, {
                          defaultValue: selected.provider,
                        })}
                        {selected.providerMessageId && (
                          <div className="text-muted-foreground break-all font-mono text-xs">
                            {selected.providerMessageId}
                          </div>
                        )}
                      </dd>
                    </>
                  )}
                  {selected.error && (
                    <>
                      <dt className="text-muted-foreground">{t('messaging.log.fields.error')}</dt>
                      <dd className="text-destructive break-words">{errorText(selected.error)}</dd>
                    </>
                  )}
                </dl>
                {selected.templateName && (
                  <div className="mt-5">
                    <h3 className="mb-1.5 text-sm font-medium">
                      {t('messaging.log.template', { name: selected.templateName })}
                    </h3>
                    {selected.templateParams && (
                      <ol className="text-muted-foreground list-decimal pl-5 text-sm">
                        {selected.templateParams.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}
                <div className="mt-5">
                  <h3 className="mb-1.5 text-sm font-medium">
                    {selected.templateName ? t('messaging.log.preview') : t('messaging.log.text')}
                  </h3>
                  {selected.body ? (
                    <p className="bg-muted whitespace-pre-wrap rounded-md p-3 text-sm">
                      {selected.body}
                    </p>
                  ) : (
                    <p className="text-muted-foreground text-sm">{t('messaging.log.erased')}</p>
                  )}
                </div>
              </SheetBody>
              {selected.status === 'FAILED' && can('settings.edit') && (
                <SheetFooter>
                  <Button loading={retry.isPending} onClick={() => retry.mutate(selected.id)}>
                    <RotateCwIcon /> {t('messaging.log.retry')}
                  </Button>
                </SheetFooter>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
