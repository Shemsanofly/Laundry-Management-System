import { zodResolver } from '@hookform/resolvers/zod';
import { portalComplaintMessageSchema } from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, SearchXIcon, SendIcon } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { ComplaintThread } from '@/features/complaints/complaint-thread';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ComplaintStatusBadge } from './badges';
import { Facts } from './portal-ui';
import { invalidatePortal, portalKeys } from './queries';
import type { ComplaintDetailDto } from './types';

type Values = z.input<typeof portalComplaintMessageSchema>;

export function PortalComplaintDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { session, can } = useAuth();
  const query = useQuery({
    queryKey: portalKeys.complaint(id),
    queryFn: () => api<ComplaintDetailDto>(`/portal/complaints/${id}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });
  const form = useForm<Values>({
    resolver: zodResolver(portalComplaintMessageSchema),
    defaultValues: { body: '' },
  });
  const reply = useMutation({
    mutationFn: (body: Values) =>
      api<ComplaintDetailDto>(`/portal/complaints/${id}/messages`, { method: 'POST', body }),
    onSuccess: (c) => {
      qc.setQueryData(portalKeys.complaint(id), c);
      invalidatePortal(qc);
      form.reset({ body: '' });
    },
    onError: (err) => showApiError(err, form),
  });

  if (query.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label={t('common.loading')}>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }
  if (query.isError) {
    return query.error instanceof ApiError && query.error.status === 404 ? (
      <EmptyState icon={SearchXIcon} title={t('complaints.notFound')} />
    ) : (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  const c = query.data;
  const closed = c.status === 'CLOSED';

  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-2 mb-2" asChild>
        <Link to="/portal/complaints">
          <ArrowLeftIcon /> {t('portal.complaints.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.subject}
            <ComplaintStatusBadge status={c.status} />
          </span>
        }
        description={c.complaintNumber}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('complaints.thread')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ComplaintThread
              complaint={c}
              viewer="customer"
              customerLabel={t('complaints.you')}
              laundryLabel={session?.tenant.name ?? ''}
            />
            {can('portal.create') &&
              (closed ? (
                <p className="text-muted-foreground border-t pt-3 text-sm">
                  {t('portal.complaints.closedHint')}
                </p>
              ) : (
                <form
                  noValidate
                  className="grid gap-2 border-t pt-4"
                  onSubmit={form.handleSubmit((v) => reply.mutate(v))}
                >
                  <Field
                    label={t('complaints.reply')}
                    htmlFor="complaint-reply"
                    error={form.formState.errors.body?.message}
                    hint={c.status === 'RESOLVED' ? t('portal.complaints.reopenHint') : undefined}
                  >
                    <Textarea rows={3} {...form.register('body')} />
                  </Field>
                  <Button type="submit" className="justify-self-end" loading={reply.isPending}>
                    <SendIcon /> {t('complaints.send')}
                  </Button>
                </form>
              ))}
          </CardContent>
        </Card>
        <Card className="content-start">
          <CardHeader>
            <CardTitle>{t('complaints.details')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Facts
              items={[
                {
                  label: t('complaints.fields.category'),
                  value: t(`complaintCategory.${c.category}`),
                },
                {
                  label: t('complaints.fields.order'),
                  value: c.order ? (
                    <Link
                      to={`/portal/orders/${c.order.id}`}
                      className="text-primary hover:underline"
                    >
                      {c.order.orderNumber}
                    </Link>
                  ) : (
                    '—'
                  ),
                },
                { label: t('complaints.fields.opened'), value: f.dateTime(c.createdAt) },
                {
                  label: t('complaints.fields.lastActivity'),
                  value: f.relative(c.lastActivityAt),
                },
              ]}
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
