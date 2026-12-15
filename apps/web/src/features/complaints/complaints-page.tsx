import { zodResolver } from '@hookform/resolvers/zod';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  ORDER_PRIORITIES,
  complaintCreateSchema,
  type ComplaintCreateInput,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { MessageSquareWarningIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { PriorityBadge } from '@/features/ops/badges';
import { CustomerCombobox, type CustomerChoice } from '@/features/orders/customer-combobox';
import { ComplaintStatusBadge } from '@/features/portal/badges';
import { invalidateServiceDesk, serviceDeskKeys } from '@/features/portal/queries';
import type { ComplaintDetailDto, ComplaintDto } from '@/features/portal/types';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';
import { useAssignees } from './use-assignees';

const ALL = '__all';
const NONE = '__none';

function ComplaintCreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const assignees = useAssignees(open);
  const [customer, setCustomer] = React.useState<CustomerChoice | null>(null);
  const form = useForm<ComplaintCreateInput>({
    resolver: zodResolver(complaintCreateSchema),
    defaultValues: {
      customerId: '',
      category: 'QUALITY',
      subject: '',
      description: '',
      priority: 'NORMAL',
      assignedToId: null,
    },
  });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (!open) return;
    setCustomer(null);
    form.reset();
  }, [open, form]);
  const create = useMutation({
    mutationFn: (body: ComplaintCreateInput) =>
      api<ComplaintDetailDto>('/complaints', { method: 'POST', body }),
    onSuccess: (c) => {
      invalidateServiceDesk(qc);
      toast.success(t('complaints.created', { number: c.complaintNumber }));
      onClose();
      void navigate(`/complaints/${c.id}`);
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('complaints.newTitle')}</DialogTitle>
          <DialogDescription>{t('complaints.newDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="staff-complaint"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <Field
            label={t('complaints.fields.customer')}
            htmlFor="sc-customer"
            error={errors.customerId?.message}
            required
          >
            {(control) => (
              <CustomerCombobox
                id={control.id}
                aria-invalid={control['aria-invalid']}
                value={customer}
                onChange={(c) => {
                  setCustomer(c);
                  form.setValue('customerId', c?.id ?? '', { shouldValidate: Boolean(c) });
                }}
              />
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('complaints.fields.category')} htmlFor="sc-category" required>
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
                        {COMPLAINT_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`complaintCategory.${c}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field label={t('complaints.fields.priority')} htmlFor="sc-priority">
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
                        {ORDER_PRIORITIES.map((p) => (
                          <SelectItem key={p} value={p}>
                            {t(`orderPriority.${p}`)}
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
            label={t('complaints.fields.subject')}
            htmlFor="sc-subject"
            error={errors.subject?.message}
            required
          >
            <Input maxLength={160} {...form.register('subject')} />
          </Field>
          <Field
            label={t('complaints.fields.description')}
            htmlFor="sc-description"
            error={errors.description?.message}
            required
          >
            <Textarea rows={4} {...form.register('description')} />
          </Field>
          <Field
            label={t('complaints.fields.assignee')}
            htmlFor="sc-assignee"
            error={errors.assignedToId?.message}
          >
            {(control) => (
              <Controller
                control={form.control}
                name="assignedToId"
                render={({ field }) => (
                  <Select
                    value={field.value ?? NONE}
                    onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                  >
                    <SelectTrigger {...control}>
                      <SelectValue />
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
                )}
              />
            )}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="staff-complaint" loading={create.isPending}>
            {t('complaints.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ComplaintsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [status, setStatus] = React.useState<string>('open');
  const [category, setCategory] = React.useState<string>(ALL);
  const [customer, setCustomer] = React.useState<CustomerChoice | null>(null);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim(), 300);
  const [page, setPage] = React.useState(1);
  const [creating, setCreating] = React.useState(false);

  React.useEffect(() => setPage(1), [status, category, customer, debounced]);

  const query = useQuery({
    queryKey: [
      ...serviceDeskKeys.complaints,
      { status, category, customer: customer?.id, debounced, page },
    ],
    queryFn: ({ signal }) =>
      api<Paginated<ComplaintDto>>('/complaints', {
        signal,
        query: {
          status: status === ALL ? undefined : status,
          category: category === ALL ? undefined : category,
          customerId: customer?.id,
          search: debounced || undefined,
          page,
          pageSize: 25,
        },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<ComplaintDto, unknown>[]>(
    () => [
      {
        id: 'subject',
        header: t('complaints.fields.subject'),
        cell: ({ row: { original: c } }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium">{c.subject}</span>
              <PriorityBadge priority={c.priority} />
            </div>
            <div className="text-muted-foreground tabular truncate text-xs">
              {[c.complaintNumber, t(`complaintCategory.${c.category}`), c.order?.orderNumber]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        ),
      },
      {
        id: 'customer',
        header: t('complaints.fields.customer'),
        cell: ({ row: { original: c } }) => (
          <div className="min-w-0">
            <div className="truncate">{c.customer.name}</div>
            <Badge variant="outline" className="mt-0.5">
              {t(`complaintSource.${c.source}`)}
            </Badge>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('complaints.fields.status'),
        cell: ({ row }) => <ComplaintStatusBadge status={row.original.status} />,
      },
      {
        id: 'assignee',
        header: t('complaints.fields.assignee'),
        cell: ({ row }) => (
          <span className={row.original.assignedTo ? '' : 'text-muted-foreground'}>
            {row.original.assignedTo?.name ?? t('complaints.unassigned')}
          </span>
        ),
      },
      {
        id: 'activity',
        header: t('complaints.fields.lastActivity'),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {f.relative(row.original.lastActivityAt)}
          </span>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive =
    status !== 'open' || category !== ALL || Boolean(customer) || Boolean(search);
  const clear = () => {
    setStatus('open');
    setCategory(ALL);
    setCustomer(null);
    setSearch('');
  };

  return (
    <>
      <PageHeader
        title={t('complaints.title')}
        description={t('complaints.description')}
        actions={
          can('complaints.create') && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon /> {t('complaints.new')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col flex-wrap gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-56">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('complaints.search')}
            aria-label={t('complaints.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-44" aria-label={t('complaints.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="open">{t('complaints.openOnly')}</SelectItem>
            <SelectItem value={ALL}>{t('portal.common.anyStatus')}</SelectItem>
            {COMPLAINT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`complaintStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="sm:w-48" aria-label={t('complaints.fields.category')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('complaints.anyCategory')}</SelectItem>
            {COMPLAINT_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {t(`complaintCategory.${c}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <CustomerCombobox
          value={customer}
          onChange={setCustomer}
          allowClear
          placeholder={t('orders.anyCustomer')}
          aria-label={t('orders.filterByCustomer')}
          className="sm:w-60"
        />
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
          getRowId={(c) => c.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={(c) => void navigate(`/complaints/${c.id}`)}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('complaints.noMatches')}
                description={t('common.tryDifferentFilters')}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={MessageSquareWarningIcon}
                title={t('complaints.emptyOpen')}
                description={t('complaints.emptyOpenDescription')}
              />
            )
          }
        />
      )}
      <ComplaintCreateDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
