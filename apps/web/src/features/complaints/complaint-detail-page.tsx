import { zodResolver } from '@hookform/resolvers/zod';
import {
  ORDER_PRIORITIES,
  complaintMessageSchema,
  complaintResolveSchema,
  type ComplaintMessageInput,
  type ComplaintResolveInput,
  type ComplaintUpdateInput,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  LockIcon,
  RotateCcwIcon,
  SearchXIcon,
  SendIcon,
  XCircleIcon,
} from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { ComplaintStatusBadge } from '@/features/portal/badges';
import { Facts } from '@/features/portal/portal-ui';
import { invalidateServiceDesk, serviceDeskKeys } from '@/features/portal/queries';
import type { ComplaintDetailDto } from '@/features/portal/types';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ComplaintThread } from './complaint-thread';
import { useAssignees } from './use-assignees';

const NONE = '__none';

function ResolveDialog({
  complaint,
  open,
  onClose,
  onDone,
}: {
  complaint: ComplaintDetailDto;
  open: boolean;
  onClose: () => void;
  onDone: (c: ComplaintDetailDto) => void;
}) {
  const { t } = useTranslation();
  const form = useForm<ComplaintResolveInput>({
    resolver: zodResolver(complaintResolveSchema),
    defaultValues: { version: complaint.version, resolution: '' },
  });
  React.useEffect(() => {
    if (open) form.reset({ version: complaint.version, resolution: '' });
  }, [open, complaint.version, form]);
  const resolve = useMutation({
    mutationFn: (body: ComplaintResolveInput) =>
      api<ComplaintDetailDto>(`/complaints/${complaint.id}/resolve`, { method: 'POST', body }),
    onSuccess: (c) => {
      toast.success(t('complaints.resolved'));
      onDone(c);
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('complaints.resolveTitle')}</DialogTitle>
          <DialogDescription>{t('complaints.resolveDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="resolve-complaint"
          noValidate
          onSubmit={form.handleSubmit((v) => resolve.mutate(v))}
        >
          <Field
            label={t('complaints.fields.resolution')}
            htmlFor="complaint-resolution"
            error={form.formState.errors.resolution?.message}
            required
          >
            <Textarea rows={4} {...form.register('resolution')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="resolve-complaint" loading={resolve.isPending}>
            {t('complaints.resolve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ComplaintDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can, session } = useAuth();
  const [resolving, setResolving] = React.useState(false);
  const canEdit = can('complaints.edit');
  const canApprove = can('complaints.approve');
  const assignees = useAssignees(canEdit);
  const query = useQuery({
    queryKey: serviceDeskKeys.complaint(id),
    queryFn: () => api<ComplaintDetailDto>(`/complaints/${id}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });
  const updated = (c: ComplaintDetailDto) => {
    qc.setQueryData(serviceDeskKeys.complaint(id), c);
    invalidateServiceDesk(qc);
  };
  const form = useForm<ComplaintMessageInput>({
    resolver: zodResolver(complaintMessageSchema),
    defaultValues: { body: '', isInternal: false },
  });
  const isInternal = form.watch('isInternal');
  const message = useMutation({
    mutationFn: (body: ComplaintMessageInput) =>
      api<ComplaintDetailDto>(`/complaints/${id}/messages`, { method: 'POST', body }),
    onSuccess: (c, v) => {
      updated(c);
      form.reset({ body: '', isInternal: v.isInternal });
    },
    onError: (err) => showApiError(err, form),
  });
  const patch = useMutation({
    mutationFn: (body: Omit<ComplaintUpdateInput, 'version'>) =>
      api<ComplaintDetailDto>(`/complaints/${id}`, {
        method: 'PATCH',
        body: { ...body, version: query.data!.version },
      }),
    onSuccess: (c) => {
      updated(c);
      toast.success(t('complaints.updated'));
    },
    onError: (err) => {
      showApiError(err);
      void query.refetch();
    },
  });
  const transition = useMutation({
    mutationFn: (action: 'close' | 'reopen') =>
      api<ComplaintDetailDto>(`/complaints/${id}/${action}`, {
        method: 'POST',
        body: { version: query.data!.version },
      }),
    onSuccess: (c, action) => {
      updated(c);
      toast.success(action === 'close' ? t('complaints.closed') : t('complaints.reopened'));
    },
    onError: (err) => {
      showApiError(err);
      void query.refetch();
    },
  });

  if (query.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label={t('common.loading')}>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (query.isError) {
    return query.error instanceof ApiError && query.error.status === 404 ? (
      <EmptyState
        icon={SearchXIcon}
        title={t('complaints.notFound')}
        action={
          <Button variant="outline" asChild>
            <Link to="/complaints">
              <ArrowLeftIcon /> {t('complaints.back')}
            </Link>
          </Button>
        }
      />
    ) : (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  const c = query.data;
  const open = c.status === 'OPEN' || c.status === 'IN_PROGRESS';

  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-2 mb-2" asChild>
        <Link to="/complaints">
          <ArrowLeftIcon /> {t('complaints.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.subject}
            <ComplaintStatusBadge status={c.status} />
          </span>
        }
        description={`${c.complaintNumber} · ${c.customer.name}`}
        actions={
          canApprove && (
            <div className="flex flex-wrap gap-2">
              {open && (
                <Button onClick={() => setResolving(true)}>
                  <CheckCircle2Icon /> {t('complaints.resolve')}
                </Button>
              )}
              {c.status === 'RESOLVED' && (
                <Button
                  variant="outline"
                  loading={transition.isPending && transition.variables === 'close'}
                  onClick={() => transition.mutate('close')}
                >
                  <XCircleIcon /> {t('complaints.close')}
                </Button>
              )}
              {!open && (
                <Button
                  variant="outline"
                  loading={transition.isPending && transition.variables === 'reopen'}
                  onClick={() => transition.mutate('reopen')}
                >
                  <RotateCcwIcon /> {t('complaints.reopen')}
                </Button>
              )}
            </div>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('complaints.thread')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ComplaintThread
              complaint={c}
              viewer="staff"
              customerLabel={c.customer.name}
              laundryLabel={session?.tenant.name ?? ''}
            />
            {canEdit && c.status !== 'CLOSED' && (
              <form
                noValidate
                className="grid gap-3 border-t pt-4"
                onSubmit={form.handleSubmit((v) => message.mutate(v))}
              >
                <Field
                  label={
                    isInternal ? t('complaints.internalNote') : t('complaints.replyToCustomer')
                  }
                  htmlFor="staff-reply"
                  error={form.formState.errors.body?.message}
                  hint={isInternal ? t('complaints.internalHint') : t('complaints.replyHint')}
                >
                  <Textarea
                    rows={3}
                    className={isInternal ? 'border-warning/60 bg-warning/5' : undefined}
                    {...form.register('body')}
                  />
                </Field>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="staff-internal"
                      checked={Boolean(isInternal)}
                      onCheckedChange={(v) => form.setValue('isInternal', v)}
                    />
                    <Label htmlFor="staff-internal" className="flex items-center gap-1 text-sm">
                      <LockIcon className="size-3.5" /> {t('complaints.internalToggle')}
                    </Label>
                  </div>
                  <Button type="submit" loading={message.isPending}>
                    <SendIcon /> {isInternal ? t('complaints.addNote') : t('complaints.send')}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('complaints.handling')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="grid gap-1.5">
                <Label htmlFor="complaint-assignee">{t('complaints.fields.assignee')}</Label>
                <Select
                  value={c.assignedTo?.id ?? NONE}
                  disabled={!canEdit || !open || patch.isPending}
                  onValueChange={(v) => patch.mutate({ assignedToId: v === NONE ? null : v })}
                >
                  <SelectTrigger id="complaint-assignee">
                    <SelectValue>{c.assignedTo?.name ?? t('complaints.unassigned')}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t('complaints.unassigned')}</SelectItem>
                    {assignees.data?.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="complaint-priority">{t('complaints.fields.priority')}</Label>
                <Select
                  value={c.priority}
                  disabled={!canEdit || !open || patch.isPending}
                  onValueChange={(v) =>
                    patch.mutate({ priority: v as (typeof ORDER_PRIORITIES)[number] })
                  }
                >
                  <SelectTrigger id="complaint-priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ORDER_PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {t(`orderPriority.${p}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {c.status === 'OPEN' && canEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={patch.isPending}
                  onClick={() => patch.mutate({ status: 'IN_PROGRESS' })}
                >
                  {t('complaints.startWorking')}
                </Button>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('complaints.details')}</CardTitle>
            </CardHeader>
            <CardContent>
              <Facts
                items={[
                  {
                    label: t('complaints.fields.customer'),
                    value: (
                      <Link
                        to={`/customers/${c.customer.id}`}
                        className="text-primary hover:underline"
                      >
                        {c.customer.name}
                      </Link>
                    ),
                  },
                  {
                    label: t('complaints.fields.category'),
                    value: t(`complaintCategory.${c.category}`),
                  },
                  {
                    label: t('complaints.fields.order'),
                    value: c.order ? (
                      <Link to={`/orders/${c.order.id}`} className="text-primary hover:underline">
                        {c.order.orderNumber}
                      </Link>
                    ) : (
                      '—'
                    ),
                  },
                  {
                    label: t('complaints.fields.invoice'),
                    value: c.invoice ? (
                      <Link
                        to={`/invoices/${c.invoice.id}`}
                        className="text-primary hover:underline"
                      >
                        {c.invoice.invoiceNumber}
                      </Link>
                    ) : (
                      '—'
                    ),
                  },
                  {
                    label: t('complaints.fields.source'),
                    value: <Badge variant="outline">{t(`complaintSource.${c.source}`)}</Badge>,
                  },
                  { label: t('complaints.fields.opened'), value: f.dateTime(c.createdAt) },
                  ...(c.resolvedBy
                    ? [{ label: t('complaints.fields.resolvedBy'), value: c.resolvedBy.name }]
                    : []),
                  ...(c.closedAt
                    ? [{ label: t('complaints.fields.closed'), value: f.dateTime(c.closedAt) }]
                    : []),
                ]}
              />
            </CardContent>
          </Card>
        </div>
      </div>
      <ResolveDialog
        complaint={c}
        open={resolving}
        onClose={() => setResolving(false)}
        onDone={updated}
      />
    </>
  );
}
