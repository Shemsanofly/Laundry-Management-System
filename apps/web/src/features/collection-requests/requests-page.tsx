import { zodResolver } from '@hookform/resolvers/zod';
import {
  COLLECTION_REQUEST_STATUSES,
  collectionRequestDeclineSchema,
  collectionRequestScheduleSchema,
  type CollectionRequestDeclineInput,
  type CollectionRequestScheduleInput,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarCheckIcon, PackageCheckIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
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
import { useBranches } from '@/features/admin-queries';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { ToggleRow } from '@/features/customers/form-bits';
import { invalidateOperations, useLinenCategories, useServices } from '@/features/ops/queries';
import { CustomerCombobox, type CustomerChoice } from '@/features/orders/customer-combobox';
import { wallTimeToIso } from '@/features/orders/order-helpers';
import { RequestStatusBadge } from '@/features/portal/badges';
import { invalidateServiceDesk, serviceDeskKeys } from '@/features/portal/queries';
import type { CollectionRequestDto } from '@/features/portal/types';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { Paginated } from '@/lib/types';

const ALL = '__all';
type ScheduleValues = CollectionRequestScheduleInput;

/** Morning, afternoon and evening start times used to prefill the collection time. */
const WINDOW_START: Record<CollectionRequestDto['timeWindow'], string> = {
  ANY: '09:00',
  MORNING: '08:00',
  AFTERNOON: '13:00',
  EVENING: '17:00',
};

function ScheduleDialog({
  request,
  onClose,
}: {
  request: CollectionRequestDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { tenant } = useSession();
  const services = useServices();
  const categories = useLinenCategories();
  const branches = useBranches();
  const activeBranches = (branches.data ?? []).filter((b) => b.isActive);
  const [collectionAt, setCollectionAt] = React.useState('');
  const form = useForm<ScheduleValues>({
    resolver: zodResolver(collectionRequestScheduleSchema),
    defaultValues: { version: 1, branchId: '', items: [] },
  });
  const { errors } = form.formState;
  const items = useFieldArray({ control: form.control, name: 'items', keyName: 'key' });
  const defaultService = services.data?.find((s) => s.isActive)?.id ?? '';
  const defaultBranch = activeBranches.length === 1 ? activeBranches[0]!.id : '';

  React.useEffect(() => {
    if (!request) return;
    setCollectionAt(`${request.requestedDate}T${WINDOW_START[request.timeWindow]}`);
    form.reset({
      version: request.version,
      branchId: defaultBranch,
      locationId: request.location?.id ?? null,
      isExpress: request.isExpress,
      priority: 'NORMAL',
      notes: request.notes ?? '',
      items: request.lines.map((l) => ({
        serviceId: defaultService,
        linenCategoryId: l.linenCategory.id,
        qtyExpected: l.quantity,
      })),
    });
    // Prefill once per opened request; later catalogue loads must not wipe edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const schedule = useMutation({
    mutationFn: (body: ScheduleValues) =>
      api<CollectionRequestDto>(`/collection-requests/${request!.id}/schedule`, {
        method: 'POST',
        body: { ...body, collectionDate: wallTimeToIso(collectionAt, tenant.settings.timezone) },
      }),
    onSuccess: (r) => {
      invalidateServiceDesk(qc);
      invalidateOperations(qc);
      toast.success(
        t('collectionRequests.scheduled', {
          number: r.requestNumber,
          order: r.order?.orderNumber ?? '',
        }),
      );
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={Boolean(request)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t('collectionRequests.scheduleTitle', { number: request?.requestNumber ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {request &&
              t('collectionRequests.scheduleDescription', { customer: request.customer.name })}
          </DialogDescription>
        </DialogHeader>
        <form
          id="schedule-request"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => schedule.mutate(v))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('collectionRequests.fields.branch')}
              htmlFor="sch-branch"
              error={errors.branchId?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="branchId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger {...control}>
                        <SelectValue placeholder={t('collectionRequests.fields.branch')} />
                      </SelectTrigger>
                      <SelectContent>
                        {activeBranches.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field label={t('collectionRequests.fields.collectionAt')} htmlFor="sch-at">
              <Input
                type="datetime-local"
                value={collectionAt}
                onChange={(e) => setCollectionAt(e.target.value)}
              />
            </Field>
          </div>
          {request?.location && (
            <p className="text-muted-foreground text-sm">
              {t('collectionRequests.collectFrom', {
                location: request.location.name,
                address: request.location.address,
              })}
            </p>
          )}
          <ToggleRow
            control={form.control}
            name="isExpress"
            label={t('portal.requests.fields.express')}
          />
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              {t('collectionRequests.fields.items')}
            </legend>
            {items.fields.map((item, i) => (
              <div key={item.key} className="grid grid-cols-[1fr_1fr_6rem_auto] items-start gap-2">
                <Controller
                  control={form.control}
                  name={`items.${i}.serviceId`}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger
                        aria-label={t('collectionRequests.fields.service')}
                        aria-invalid={errors.items?.[i]?.serviceId ? true : undefined}
                      >
                        <SelectValue placeholder={t('collectionRequests.fields.service')} />
                      </SelectTrigger>
                      <SelectContent>
                        {services.data
                          ?.filter((s) => s.isActive)
                          .map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <Controller
                  control={form.control}
                  name={`items.${i}.linenCategoryId`}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger
                        aria-label={t('collectionRequests.fields.item')}
                        aria-invalid={errors.items?.[i]?.linenCategoryId ? true : undefined}
                      >
                        <SelectValue placeholder={t('collectionRequests.fields.item')} />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.data
                          ?.filter((c) => c.isActive || c.id === field.value)
                          .map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  aria-label={t('collectionRequests.fields.quantity')}
                  aria-invalid={errors.items?.[i]?.qtyExpected ? true : undefined}
                  {...form.register(`items.${i}.qtyExpected`, { valueAsNumber: true })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('collectionRequests.removeItem')}
                  onClick={() => items.remove(i)}
                >
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            {items.fields.length === 0 && (
              <p className="text-muted-foreground text-sm">{t('collectionRequests.noEstimate')}</p>
            )}
            {errors.items?.message && (
              <p className="text-destructive text-xs">{errors.items.message}</p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => {
                // Offer the customer's requested lines first, then a blank line.
                const used = new Set(form.getValues('items').map((x) => x.linenCategoryId));
                const next = request?.lines.find((l) => !used.has(l.linenCategory.id));
                items.append({
                  serviceId: defaultService,
                  linenCategoryId: next?.linenCategory.id ?? '',
                  qtyExpected: next?.quantity ?? 1,
                });
              }}
            >
              <PlusIcon /> {t('collectionRequests.addItem')}
            </Button>
          </fieldset>
          <Field label={t('portal.requests.fields.notes')} htmlFor="sch-notes">
            <Textarea rows={2} {...form.register('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="schedule-request" loading={schedule.isPending}>
            <CalendarCheckIcon /> {t('collectionRequests.schedule')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeclineDialog({
  request,
  onClose,
}: {
  request: CollectionRequestDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<CollectionRequestDeclineInput>({
    resolver: zodResolver(collectionRequestDeclineSchema),
    defaultValues: { version: 1, reason: '' },
  });
  React.useEffect(() => {
    if (request) form.reset({ version: request.version, reason: '' });
  }, [request, form]);
  const decline = useMutation({
    mutationFn: (body: CollectionRequestDeclineInput) =>
      api<CollectionRequestDto>(`/collection-requests/${request!.id}/decline`, {
        method: 'POST',
        body,
      }),
    onSuccess: (r) => {
      invalidateServiceDesk(qc);
      toast.success(t('collectionRequests.declined', { number: r.requestNumber }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });
  return (
    <Dialog open={Boolean(request)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('collectionRequests.declineTitle', { number: request?.requestNumber ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('collectionRequests.declineDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="decline-request"
          noValidate
          onSubmit={form.handleSubmit((v) => decline.mutate(v))}
        >
          <Field
            label={t('collectionRequests.fields.reason')}
            htmlFor="decline-reason"
            error={form.formState.errors.reason?.message}
            required
          >
            <Textarea rows={3} {...form.register('reason')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="decline-request"
            variant="destructive"
            loading={decline.isPending}
          >
            {t('collectionRequests.decline')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CollectionRequestsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const canHandle = can('orders.create');
  const [status, setStatus] = React.useState<string>('REQUESTED');
  const [customer, setCustomer] = React.useState<CustomerChoice | null>(null);
  const [page, setPage] = React.useState(1);
  const [scheduling, setScheduling] = React.useState<CollectionRequestDto | null>(null);
  const [declining, setDeclining] = React.useState<CollectionRequestDto | null>(null);

  React.useEffect(() => setPage(1), [status, customer]);

  const query = useQuery({
    queryKey: [...serviceDeskKeys.requests, { status, customer: customer?.id, page }],
    queryFn: ({ signal }) =>
      api<Paginated<CollectionRequestDto>>('/collection-requests', {
        signal,
        query: {
          status: status === ALL ? undefined : status,
          customerId: customer?.id,
          page,
          pageSize: 25,
        },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<CollectionRequestDto, unknown>[]>(
    () => [
      {
        id: 'request',
        header: t('collectionRequests.fields.request'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{r.customer.name}</div>
            <div className="text-muted-foreground tabular truncate text-xs">
              {[r.requestNumber, r.location?.name].filter(Boolean).join(' · ')}
            </div>
          </div>
        ),
      },
      {
        id: 'date',
        header: t('portal.requests.fields.date'),
        cell: ({ row: { original: r } }) => (
          <div className="grid gap-0.5">
            <span className="tabular">{f.date(r.requestedDate)}</span>
            <span className="text-muted-foreground flex items-center gap-1 text-xs">
              {t(`collectionWindow.${r.timeWindow}`)}
              {r.isExpress && <Badge variant="warning">{t('portal.common.express')}</Badge>}
            </span>
          </div>
        ),
      },
      {
        id: 'estimate',
        header: t('portal.requests.fields.estimate'),
        cell: ({ row: { original: r } }) =>
          r.lines.length ? (
            <span className="text-xs">
              {r.lines.map((l) => `${f.number(l.quantity)} × ${l.linenCategory.name}`).join(', ')}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'status',
        header: t('portal.requests.fields.status'),
        cell: ({ row: { original: r } }) => (
          <div className="grid gap-0.5">
            <RequestStatusBadge status={r.status} />
            {r.order && (
              <Link
                to={`/orders/${r.order.id}`}
                className="tabular text-primary text-xs hover:underline"
              >
                {r.order.orderNumber}
              </Link>
            )}
            {r.declineReason && (
              <span className="text-muted-foreground max-w-56 text-xs">{r.declineReason}</span>
            )}
          </div>
        ),
      },
      {
        id: 'requested',
        header: t('portal.requests.fields.requested'),
        cell: ({ row: { original: r } }) => (
          <span className="text-muted-foreground text-xs">
            {f.relative(r.createdAt)}
            {r.requestedBy && <span className="block">{r.requestedBy.name}</span>}
          </span>
        ),
      },
      ...(canHandle
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t('common.moreActions')}</span>,
              cell: ({ row: { original: r } }: { row: { original: CollectionRequestDto } }) =>
                r.status === 'REQUESTED' ? (
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setDeclining(r)}>
                      {t('collectionRequests.decline')}
                    </Button>
                    <Button size="sm" onClick={() => setScheduling(r)}>
                      {t('collectionRequests.schedule')}
                    </Button>
                  </div>
                ) : null,
            } satisfies ColumnDef<CollectionRequestDto, unknown>,
          ]
        : []),
    ],
    [t, f, canHandle],
  );

  const filtersActive = status !== 'REQUESTED' || Boolean(customer);

  return (
    <>
      <PageHeader
        title={t('collectionRequests.title')}
        description={t('collectionRequests.description')}
      />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-48" aria-label={t('portal.requests.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('portal.common.anyStatus')}</SelectItem>
            {COLLECTION_REQUEST_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`requestStatus.${s}`)}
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
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus('REQUESTED');
              setCustomer(null);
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
          empty={
            <EmptyState
              icon={PackageCheckIcon}
              title={
                filtersActive ? t('collectionRequests.noMatches') : t('collectionRequests.empty')
              }
              description={
                filtersActive
                  ? t('common.tryDifferentFilters')
                  : t('collectionRequests.emptyDescription')
              }
            />
          }
        />
      )}
      <ScheduleDialog request={scheduling} onClose={() => setScheduling(null)} />
      <DeclineDialog request={declining} onClose={() => setDeclining(null)} />
    </>
  );
}
