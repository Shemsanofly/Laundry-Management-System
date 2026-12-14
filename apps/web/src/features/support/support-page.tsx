/**
 * Support requests to LinenFlow, from inside a workspace. Works while the subscription is
 * inactive (the API allows it), so a read-only workspace can always ask for help.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  supportMessageSchema,
  supportTicketCreateSchema,
  type Paginated,
  type SupportCategory,
  type SupportTicketCreateInput,
  type SupportTicketDetailDto,
  type SupportTicketDto,
} from '@linenflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftIcon, LifeBuoyIcon, PlusIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { api, ApiError } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { SupportThread } from './support-thread';

const ALL = '__all';
const KEY = ['support'] as const;

/**
 * `?new=<category>` opens the new-request form (e.g. `?new=billing` from the Billing page);
 * returns the category to preselect, `null` for no form, or `undefined` for the default.
 */
export function newTicketPreset(params: URLSearchParams): SupportCategory | null | undefined {
  const value = params.get('new');
  if (value === null) return null;
  const upper = value.trim().toUpperCase().replace(/-/g, '_');
  return (SUPPORT_CATEGORIES as readonly string[]).includes(upper)
    ? (upper as SupportCategory)
    : undefined;
}

const STATUS_VARIANT = {
  OPEN: 'info',
  IN_PROGRESS: 'default',
  WAITING_ON_CUSTOMER: 'warning',
  RESOLVED: 'success',
  CLOSED: 'secondary',
} as const;

export function SupportStatusBadge({ status }: { status: SupportTicketDto['status'] }) {
  const { t } = useTranslation();
  return <Badge variant={STATUS_VARIANT[status]}>{t(`support.status.${status}`)}</Badge>;
}

export function NewTicketDialog({
  open,
  category,
  onClose,
}: {
  open: boolean;
  category?: SupportCategory;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const defaults = React.useCallback(
    (): SupportTicketCreateInput => ({
      subject: '',
      category: category ?? 'QUESTION',
      priority: 'NORMAL',
      message: '',
    }),
    [category],
  );
  const form = useForm<SupportTicketCreateInput>({
    resolver: zodResolver(supportTicketCreateSchema),
    defaultValues: defaults(),
  });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (open) form.reset(defaults());
  }, [open, defaults, form]);
  const create = useMutation({
    mutationFn: (body: SupportTicketCreateInput) =>
      api<SupportTicketDetailDto>('/support', { method: 'POST', body }),
    onSuccess: (ticket) => {
      void qc.invalidateQueries({ queryKey: KEY });
      toast.success(t('support.created', { number: ticket.ticketNumber }));
      onClose();
      void navigate(`/support/${ticket.id}`);
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !create.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('support.newTitle')}</DialogTitle>
          <DialogDescription>{t('support.newDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="support-new"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('support.fields.category')} htmlFor="sn-category" required>
              {(control) => (
                <Controller
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SUPPORT_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`support.category.${c}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field label={t('support.fields.priority')} htmlFor="sn-priority">
              {(control) => (
                <Controller
                  control={form.control}
                  name="priority"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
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
                  )}
                />
              )}
            </Field>
          </div>
          <Field
            label={t('support.fields.subject')}
            htmlFor="sn-subject"
            error={errors.subject?.message}
            required
          >
            <Input maxLength={160} {...form.register('subject')} />
          </Field>
          <Field
            label={t('support.fields.message')}
            htmlFor="sn-message"
            error={errors.message?.message}
            hint={t('support.messageHint')}
            required
          >
            <Textarea rows={5} maxLength={5000} {...form.register('message')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="support-new" loading={create.isPending}>
            {t('support.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SupportPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = React.useState<string>('open');
  const [page, setPage] = React.useState(1);
  const [dialog, setDialog] = React.useState<{ category?: SupportCategory } | null>(null);
  React.useEffect(() => setPage(1), [status]);

  // `?new=billing` (from the Billing page) opens the form once, then leaves the URL clean.
  React.useEffect(() => {
    const preset = newTicketPreset(searchParams);
    if (preset === null) return;
    setDialog({ category: preset });
    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const query = useQuery({
    queryKey: [...KEY, 'list', { status, page }],
    queryFn: ({ signal }) =>
      api<Paginated<SupportTicketDto>>('/support', {
        signal,
        query: { status: status === ALL ? undefined : status, page, pageSize: 25 },
      }),
    placeholderData: keepPreviousData,
  });

  const columns = React.useMemo<ColumnDef<SupportTicketDto, unknown>[]>(
    () => [
      {
        id: 'subject',
        header: t('support.fields.subject'),
        cell: ({ row: { original: s } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{s.subject}</div>
            <div className="text-muted-foreground tabular truncate text-xs">
              {s.ticketNumber} · {t(`support.category.${s.category}`)}
            </div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('support.fields.status'),
        cell: ({ row }) => <SupportStatusBadge status={row.original.status} />,
      },
      {
        id: 'openedBy',
        header: t('support.fields.openedBy'),
        cell: ({ row }) => <span>{row.original.createdBy?.name ?? '—'}</span>,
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

  return (
    <>
      <PageHeader
        title={t('support.title')}
        description={t('support.description')}
        actions={
          <Button onClick={() => setDialog({})}>
            <PlusIcon /> {t('support.new')}
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-48" aria-label={t('support.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="open">{t('support.openOnly')}</SelectItem>
            <SelectItem value={ALL}>{t('support.anyStatus')}</SelectItem>
            {SUPPORT_TICKET_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`support.status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
          onRowClick={(r) => void navigate(`/support/${r.id}`)}
          empty={
            <EmptyState
              icon={LifeBuoyIcon}
              title={t('support.empty')}
              description={t('support.emptyDescription')}
            />
          }
        />
      )}
      <NewTicketDialog
        open={dialog !== null}
        category={dialog?.category}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

type ReplyForm = z.input<typeof supportMessageSchema>;

export function SupportTicketPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const key = [...KEY, 'ticket', id] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<SupportTicketDetailDto>(`/support/${id}`, { signal }),
  });
  const form = useForm<ReplyForm>({
    resolver: zodResolver(supportMessageSchema),
    defaultValues: { body: '' },
  });
  const send = useMutation({
    mutationFn: (body: ReplyForm) =>
      api<SupportTicketDetailDto>(`/support/${id}/messages`, { method: 'POST', body }),
    onSuccess: (ticket) => {
      qc.setQueryData(key, ticket);
      void qc.invalidateQueries({ queryKey: [...KEY, 'list'] });
      form.reset({ body: '' });
      toast.success(t('support.replySent'));
    },
    onError: (err) => showApiError(err, form),
  });

  if (query.isPending)
    return (
      <div className="grid gap-3" role="status" aria-label={t('common.loading')}>
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (query.isError)
    return query.error instanceof ApiError && query.error.status === 404 ? (
      <EmptyState
        title={t('support.notFound')}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/support">{t('support.back')}</Link>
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
  const closed = ticket.status === 'CLOSED';

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/support">
          <ArrowLeftIcon /> {t('support.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {ticket.subject}
            <SupportStatusBadge status={ticket.status} />
          </span>
        }
        description={t('support.ticketMeta', {
          number: ticket.ticketNumber,
          category: t(`support.category.${ticket.category}`),
          date: f.dateTime(ticket.createdAt),
        })}
      />
      <div className="grid max-w-3xl gap-4">
        <Card className="p-4">
          <SupportThread messages={ticket.messages} viewer="workspace" />
        </Card>
        {closed ? (
          <p className="text-muted-foreground text-sm">{t('support.closedNotice')}</p>
        ) : (
          <Card className="p-4">
            <form
              noValidate
              className="grid gap-3"
              onSubmit={form.handleSubmit((v) => send.mutate(v))}
            >
              <Field
                label={t('support.reply')}
                htmlFor="support-reply"
                error={form.formState.errors.body?.message}
                hint={ticket.status === 'RESOLVED' ? t('support.reopenHint') : undefined}
              >
                <Textarea rows={4} maxLength={5000} {...form.register('body')} />
              </Field>
              <div>
                <Button type="submit" loading={send.isPending}>
                  {t('support.send')}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}
