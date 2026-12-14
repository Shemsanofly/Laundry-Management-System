import { zodResolver } from '@hookform/resolvers/zod';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  supportMessageSchema,
  type Paginated,
  type PlatformSupportTicketDetailDto,
  type PlatformSupportTicketDto,
  type PlatformSupportUpdateInput,
} from '@linenflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftIcon, LifeBuoyIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { SupportThread } from '@/features/support/support-thread';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError } from '@/lib/api';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import {
  DetailRow,
  PageSkeleton,
  Section,
  TicketPriorityBadge,
  TicketStatusBadge,
  showPlatformError,
} from './platform-ui';

const ALL = '__all';
const NONE = 'none';

function useAssignees() {
  return useQuery({
    queryKey: ['platform', 'support', 'assignees'],
    queryFn: ({ signal }) =>
      platformApi<{ data: { id: string; name: string }[] }>('/support/assignees', { signal }),
    select: (r) => r.data,
  });
}

export function SupportListPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { session } = usePlatformAuth();
  const assignees = useAssignees();
  const [status, setStatus] = React.useState<string>('open');
  const [priority, setPriority] = React.useState<string>(ALL);
  const [category, setCategory] = React.useState<string>(ALL);
  const [assignee, setAssignee] = React.useState<string>(ALL);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim(), 300);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status, priority, category, assignee, debounced]);

  const query = useQuery({
    queryKey: [
      'platform',
      'support',
      'list',
      { status, priority, category, assignee, debounced, page },
    ],
    queryFn: ({ signal }) =>
      platformApi<Paginated<PlatformSupportTicketDto>>('/support', {
        signal,
        query: {
          status: status === ALL ? undefined : status,
          priority: priority === ALL ? undefined : priority,
          category: category === ALL ? undefined : category,
          assignedToId: assignee === ALL ? undefined : assignee,
          search: debounced || undefined,
          page,
          pageSize: 25,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const columns = React.useMemo<ColumnDef<PlatformSupportTicketDto, unknown>[]>(
    () => [
      {
        id: 'subject',
        header: t('support.fields.subject'),
        cell: ({ row: { original: s } }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium">{s.subject}</span>
              <TicketPriorityBadge priority={s.priority} />
            </div>
            <div className="text-muted-foreground tabular truncate text-xs">
              {s.ticketNumber} · {t(`support.category.${s.category}`)}
            </div>
          </div>
        ),
      },
      {
        id: 'tenant',
        header: t('platform.tenants.workspace'),
        cell: ({ row: { original: s } }) => (
          <div className="min-w-0">
            <div className="truncate">{s.tenant.name}</div>
            <div className="text-muted-foreground truncate text-xs">{s.createdBy?.name ?? '—'}</div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('support.fields.status'),
        cell: ({ row }) => <TicketStatusBadge status={row.original.status} />,
      },
      {
        id: 'assignee',
        header: t('support.fields.assignee'),
        cell: ({ row }) => (
          <span className={row.original.assignedTo ? '' : 'text-muted-foreground'}>
            {row.original.assignedTo?.name ?? t('support.unassigned')}
          </span>
        ),
      },
      {
        id: 'activity',
        header: t('support.fields.lastActivity'),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {f.relative(row.original.lastMessageAt)}
          </span>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive =
    status !== 'open' ||
    priority !== ALL ||
    category !== ALL ||
    assignee !== ALL ||
    Boolean(search);

  return (
    <>
      <PageHeader
        title={t('platform.support.title')}
        description={t('platform.support.description')}
      />
      <div className="mb-3 flex flex-col flex-wrap gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-56">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('platform.support.search')}
            aria-label={t('platform.support.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-44" aria-label={t('support.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="open">{t('support.openOnly')}</SelectItem>
            <SelectItem value={ALL}>{t('platform.anyStatus')}</SelectItem>
            {SUPPORT_TICKET_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`support.status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={priority} onValueChange={setPriority}>
          <SelectTrigger className="sm:w-36" aria-label={t('support.fields.priority')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.support.anyPriority')}</SelectItem>
            {SUPPORT_PRIORITIES.map((p) => (
              <SelectItem key={p} value={p}>
                {t(`support.priority.${p}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="sm:w-44" aria-label={t('support.fields.category')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.support.anyCategory')}</SelectItem>
            {SUPPORT_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {t(`support.category.${c}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={assignee} onValueChange={setAssignee}>
          <SelectTrigger className="sm:w-44" aria-label={t('support.fields.assignee')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.support.anyAssignee')}</SelectItem>
            {session && (
              <SelectItem value={session.operator.id}>{t('platform.support.mine')}</SelectItem>
            )}
            <SelectItem value={NONE}>{t('support.unassigned')}</SelectItem>
            {assignees.data
              ?.filter((a) => a.id !== session?.operator.id)
              .map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        {filtersActive && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus('open');
              setPriority(ALL);
              setCategory(ALL);
              setAssignee(ALL);
              setSearch('');
            }}
          >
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
          getRowId={(r) => r.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(r) => void navigate(`/platform/support/${r.id}`)}
          empty={
            <EmptyState
              icon={LifeBuoyIcon}
              title={filtersActive ? t('platform.support.noMatch') : t('platform.support.empty')}
              description={filtersActive ? t('common.tryDifferentFilters') : undefined}
            />
          }
        />
      )}
    </>
  );
}

type ReplyForm = z.input<typeof supportMessageSchema>;

export function SupportDetailPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const { can } = usePlatformAuth();
  const reply = can('support.reply');
  const assignees = useAssignees();
  const [internal, setInternal] = React.useState(false);
  const key = ['platform', 'support', 'ticket', id] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      platformApi<PlatformSupportTicketDetailDto>(`/support/${id}`, { signal }),
  });
  const applied = (ticket: PlatformSupportTicketDetailDto) => {
    qc.setQueryData(key, ticket);
    void qc.invalidateQueries({ queryKey: ['platform', 'support', 'list'] });
  };
  const form = useForm<ReplyForm>({
    resolver: zodResolver(supportMessageSchema),
    defaultValues: { body: '' },
  });
  const send = useMutation({
    mutationFn: (body: { body: string; internal: boolean }) =>
      platformApi<PlatformSupportTicketDetailDto>(`/support/${id}/messages`, {
        method: 'POST',
        body,
      }),
    onSuccess: (ticket, vars) => {
      applied(ticket);
      form.reset({ body: '' });
      toast.success(
        vars.internal ? t('platform.support.noteAdded') : t('platform.support.replied'),
      );
    },
    onError: (err) => showPlatformError(err, form),
  });
  const update = useMutation({
    mutationFn: (body: PlatformSupportUpdateInput) =>
      platformApi<PlatformSupportTicketDetailDto>(`/support/${id}`, { method: 'PATCH', body }),
    onSuccess: (ticket) => {
      applied(ticket);
      toast.success(t('platform.support.updated'));
    },
    onError: (err) => {
      showPlatformError(err);
      if (err instanceof ApiError && err.status === 409) void query.refetch();
    },
  });

  if (query.isPending) return <PageSkeleton />;
  if (query.isError)
    return query.error instanceof ApiError && query.error.status === 404 ? (
      <EmptyState
        title={t('support.notFound')}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/platform/support">{t('platform.support.back')}</Link>
          </Button>
        }
      />
    ) : (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  const ticket = query.data;
  const patch = (change: Omit<PlatformSupportUpdateInput, 'version'>) =>
    update.mutate({ ...change, version: ticket.version } as PlatformSupportUpdateInput);

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/platform/support">
          <ArrowLeftIcon /> {t('platform.support.back')}
        </Link>
      </Button>
      <PageHeader
        title={ticket.subject}
        description={`${ticket.ticketNumber} · ${t(`support.category.${ticket.category}`)}`}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="grid content-start gap-4">
          <Section title={t('support.thread')}>
            <SupportThread messages={ticket.messages} viewer="operator" />
          </Section>
          {reply && (
            <Section title={internal ? t('platform.support.addNote') : t('platform.support.reply')}>
              <form
                noValidate
                className="grid gap-3"
                onSubmit={form.handleSubmit((v) => send.mutate({ body: v.body, internal }))}
              >
                <Field
                  label={t('support.fields.message')}
                  htmlFor="p-reply"
                  error={form.formState.errors.body?.message}
                  hint={internal ? t('platform.support.noteHint') : t('platform.support.replyHint')}
                >
                  <Textarea rows={4} maxLength={5000} {...form.register('body')} />
                </Field>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="p-internal"
                      checked={internal}
                      onCheckedChange={(v) => setInternal(Boolean(v))}
                    />
                    <Label htmlFor="p-internal">{t('platform.support.internal')}</Label>
                  </div>
                  <Button type="submit" loading={send.isPending}>
                    {internal ? t('platform.support.addNote') : t('platform.support.send')}
                  </Button>
                </div>
              </form>
            </Section>
          )}
        </div>
        <Section title={t('platform.support.details')} className="content-start">
          <dl>
            <DetailRow label={t('platform.tenants.workspace')}>
              <Link
                to={`/platform/tenants/${ticket.tenant.id}`}
                className="text-primary hover:underline"
              >
                {ticket.tenant.name}
              </Link>
            </DetailRow>
            <DetailRow label={t('support.fields.openedBy')}>
              {ticket.createdBy?.name ?? '—'}
              {ticket.createdByEmail && (
                <div className="text-muted-foreground text-xs">{ticket.createdByEmail}</div>
              )}
            </DetailRow>
            <DetailRow label={t('support.fields.created')}>
              {f.dateTime(ticket.createdAt)}
            </DetailRow>
            {ticket.resolvedAt && (
              <DetailRow label={t('support.fields.resolved')}>
                {f.dateTime(ticket.resolvedAt)}
              </DetailRow>
            )}
          </dl>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="p-status">{t('support.fields.status')}</Label>
              <Select
                value={ticket.status}
                disabled={!reply || update.isPending}
                onValueChange={(v) => patch({ status: v as PlatformSupportUpdateInput['status'] })}
              >
                <SelectTrigger id="p-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORT_TICKET_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`support.status.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="p-priority">{t('support.fields.priority')}</Label>
              <Select
                value={ticket.priority}
                disabled={!reply || update.isPending}
                onValueChange={(v) =>
                  patch({ priority: v as PlatformSupportUpdateInput['priority'] })
                }
              >
                <SelectTrigger id="p-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORT_PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {t(`support.priority.${p}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="p-assignee">{t('support.fields.assignee')}</Label>
              <Select
                value={ticket.assignedTo?.id ?? NONE}
                disabled={!reply || update.isPending}
                onValueChange={(v) => patch({ assignedToId: v === NONE ? null : v })}
              >
                <SelectTrigger id="p-assignee">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('support.unassigned')}</SelectItem>
                  {ticket.assignedTo &&
                    !assignees.data?.some((a) => a.id === ticket.assignedTo?.id) && (
                      <SelectItem value={ticket.assignedTo.id}>{ticket.assignedTo.name}</SelectItem>
                    )}
                  {assignees.data?.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </Section>
      </div>
    </>
  );
}
