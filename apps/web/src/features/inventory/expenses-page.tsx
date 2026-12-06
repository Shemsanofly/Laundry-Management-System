import { zodResolver } from '@hookform/resolvers/zod';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  PAYMENT_METHODS,
  expenseInputSchema,
  type ExpenseDto,
  type ExpenseListDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  CheckIcon,
  DownloadIcon,
  LinkIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  WalletIcon,
  XIcon,
} from 'lucide-react';
import * as React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import { useConfirm } from '@/components/common/confirm-dialog';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { useAuth, useSession } from '@/features/auth/auth-context';
import { dateOnlyAsInstant } from '@/features/finance/money';
import { todayInZone } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import {
  ALL,
  BranchSelect,
  ExpenseStatusBadge,
  ReasonDialog,
  SupplierCombobox,
  type SupplierRef,
} from './common';
import { invalidateCosts, invKeys, useMachineOptions } from './queries';

type FormValues = z.input<typeof expenseInputSchema>;
const NEW = 'new';

export function ExpensesPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can, canAny } = useAuth();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const [status, setStatus] = React.useState(ALL);
  const [category, setCategory] = React.useState(ALL);
  const [branchId, setBranchId] = React.useState<string | null>(null);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState<ExpenseDto | typeof NEW | null>(null);
  React.useEffect(() => setPage(1), [debounced, status, category, branchId, from, to]);

  const filters = {
    search: debounced || undefined,
    status: status === ALL ? undefined : status,
    category: category === ALL ? undefined : category,
    branchId: branchId ?? undefined,
    from: from || undefined,
    to: to || undefined,
  };
  const query = useQuery({
    queryKey: [...invKeys.expenses, 'list', filters, page],
    queryFn: ({ signal }) =>
      api<ExpenseListDto>('/expenses', { signal, query: { ...filters, page, pageSize: 25 } }),
    placeholderData: (prev) => prev,
  });
  const exportCsv = useMutation({
    mutationFn: () => download('/expenses/export', filters, 'expenses-export.csv'),
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<ExpenseDto, unknown>[]>(
    () => [
      {
        id: 'date',
        header: t('expenses.fields.date'),
        cell: ({ row: { original: e } }) => (
          <div className="tabular text-xs">
            <div>{f.date(dateOnlyAsInstant(e.expenseDate))}</div>
            <div className="text-muted-foreground">{e.expenseNumber}</div>
          </div>
        ),
      },
      {
        id: 'description',
        header: t('expenses.fields.description'),
        cell: ({ row: { original: e } }) => (
          <div className="min-w-0 max-w-80">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium">{e.description}</span>
              {e.isLinked && (
                <Badge variant="outline" title={t('expenses.linkedHint')}>
                  <LinkIcon /> {t('expenses.linked')}
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground truncate text-xs">
              {[e.supplier?.name, e.machine?.name].filter(Boolean).join(' · ') || '—'}
            </div>
          </div>
        ),
      },
      {
        id: 'category',
        header: t('expenses.fields.category'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {t(`expenses.category.${row.original.category}`)}
          </span>
        ),
      },
      {
        id: 'branch',
        header: t('expenses.fields.branch'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.branch?.name ?? t('expenses.workspaceWide')}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('expenses.fields.status'),
        cell: ({ row }) => <ExpenseStatusBadge status={row.original.status} />,
      },
      {
        id: 'amount',
        header: () => <div className="text-right">{t('expenses.fields.amount')}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right font-medium">
            {f.money(row.original.amount, 'TZS')}
          </div>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(
    debounced || status !== ALL || category !== ALL || branchId || from || to,
  );
  const clear = () => {
    setSearch('');
    setStatus(ALL);
    setCategory(ALL);
    setBranchId(null);
    setFrom('');
    setTo('');
  };

  return (
    <>
      <PageHeader
        title={t('expenses.title')}
        description={t('expenses.description')}
        actions={
          <>
            {canAny(['reports.export', 'expenses.approve']) && (
              <Button
                variant="outline"
                loading={exportCsv.isPending}
                onClick={() => exportCsv.mutate()}
              >
                <DownloadIcon /> {t('expenses.export')}
              </Button>
            )}
            {can('expenses.create') && (
              <Button onClick={() => setOpen(NEW)}>
                <PlusIcon /> {t('expenses.add')}
              </Button>
            )}
          </>
        }
      />
      {query.data && (
        <section
          aria-label={t('expenses.totalsTitle')}
          className="mb-4 grid gap-4 sm:grid-cols-2 lg:w-2/3"
        >
          <Card>
            <CardContent>
              <p className="text-muted-foreground text-[13px]">{t('expenses.totalMatching')}</p>
              <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">
                {f.money(query.data.totals.amount, 'TZS')}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <p className="text-muted-foreground text-[13px]">{t('expenses.totalApproved')}</p>
              <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">
                {f.money(query.data.totals.approved, 'TZS')}
              </p>
              <p className="text-muted-foreground mt-0.5 text-xs">{t('expenses.approvedHint')}</p>
            </CardContent>
          </Card>
        </section>
      )}
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        <div className="grid gap-1.5 lg:w-56">
          <Label htmlFor="exp-search" className="text-muted-foreground text-xs">
            {t('common.search')}
          </Label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
            <Input
              id="exp-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('expenses.searchPlaceholder')}
              className="pl-8"
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="exp-status" className="text-muted-foreground text-xs">
            {t('expenses.fields.status')}
          </Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="exp-status" className="lg:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('expenses.anyStatus')}</SelectItem>
              {EXPENSE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`expenses.status.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="exp-category" className="text-muted-foreground text-xs">
            {t('expenses.fields.category')}
          </Label>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger id="exp-category" className="lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('expenses.anyCategory')}</SelectItem>
              {EXPENSE_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {t(`expenses.category.${c}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="exp-branch" className="text-muted-foreground text-xs">
            {t('expenses.fields.branch')}
          </Label>
          <BranchSelect
            value={branchId}
            onChange={setBranchId}
            allLabel={t('inventory.allBranches')}
            className="lg:w-44"
            control={{ id: 'exp-branch', 'aria-invalid': undefined, 'aria-describedby': undefined }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="exp-from" className="text-muted-foreground text-xs">
            {t('inventory.from')}
          </Label>
          <Input
            id="exp-from"
            type="date"
            className="lg:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="exp-to" className="text-muted-foreground text-xs">
            {t('inventory.to')}
          </Label>
          <Input
            id="exp-to"
            type="date"
            className="lg:w-40"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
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
          getRowId={(e) => e.id}
          loading={query.isFetching}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={setOpen}
          empty={
            <EmptyState
              icon={filtersActive ? SearchIcon : WalletIcon}
              title={filtersActive ? t('expenses.noMatches') : t('expenses.empty')}
              description={
                filtersActive ? t('common.tryDifferentFilters') : t('expenses.emptyDescription')
              }
            />
          }
        />
      )}
      <ExpenseDialog expense={open} onClose={() => setOpen(null)} />
    </>
  );
}

function ExpenseDialog({
  expense,
  onClose,
}: {
  expense: ExpenseDto | typeof NEW | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(expense)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        {expense && (
          <ExpenseForm
            key={expense === NEW ? NEW : `${expense.id}-${expense.version}`}
            expense={expense === NEW ? null : expense}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ExpenseForm({ expense, onClose }: { expense: ExpenseDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can, session } = useAuth();
  const { tenant } = useSession();
  const today = todayInZone(tenant.settings.timezone);
  const { confirm, dialog } = useConfirm();
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [supplier, setSupplier] = React.useState<SupplierRef | null>(expense?.supplier ?? null);

  const approved = expense?.status === 'APPROVED';
  const linked = Boolean(expense?.isLinked);
  const editable = !approved && (expense ? can('expenses.edit') : can('expenses.create'));
  // Branch-restricted users without approval rights must file expenses against their branches.
  const allowWorkspace =
    Boolean(session?.user.allBranches) || can('expenses.approve') || expense?.branch == null;

  const form = useForm<FormValues>({
    resolver: zodResolver(expenseInputSchema),
    defaultValues: {
      category: expense?.category ?? 'OTHER',
      description: expense?.description ?? '',
      amount: expense?.amount ?? '',
      expenseDate: expense?.expenseDate ?? today,
      branchId: expense ? (expense.branch?.id ?? null) : null,
      supplierId: expense?.supplier?.id ?? null,
      machineId: expense?.machine?.id ?? null,
      paymentMethod: expense?.paymentMethod ?? null,
      reference: expense?.reference ?? '',
      notes: expense?.notes ?? '',
    },
  });
  const { errors } = form.formState;
  const branchId = useWatch({ control: form.control, name: 'branchId' });
  const machines = useMachineOptions(branchId);
  const refresh = () => invalidateCosts(qc, invKeys.expenses);

  const onError = (err: unknown) => {
    if (err instanceof ApiError && err.code === 'EXPENSE_APPROVED')
      toast.error(t('expenses.approvedLocked'));
    else if (err instanceof ApiError && err.code === 'EXPENSE_LINKED')
      toast.error(t('expenses.linkedLocked'));
    else if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
      toast.error(t('expenses.versionConflict'));
      refresh();
    } else showApiError(err, form);
  };

  const save = useMutation({
    mutationFn: (values: FormValues) => {
      if (!expense) return api<ExpenseDto>('/expenses', { method: 'POST', body: values });
      // Amount, category and machine of a maintenance cost are set on the maintenance job.
      const body: Record<string, unknown> = { ...values, version: expense.version };
      if (linked) {
        delete body.amount;
        delete body.category;
        delete body.machineId;
      }
      return api<ExpenseDto>(`/expenses/${expense.id}`, { method: 'PATCH', body });
    },
    onSuccess: (e) => {
      refresh();
      toast.success(
        expense
          ? t('expenses.saved', { number: e.expenseNumber })
          : t('expenses.created', { number: e.expenseNumber }),
      );
      onClose();
    },
    onError,
  });

  const decide = useMutation({
    mutationFn: (input: { approve: boolean; reason?: string }) =>
      api<ExpenseDto>(`/expenses/${expense!.id}/${input.approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: { version: expense!.version, reason: input.reason },
      }),
    onSuccess: (e, input) => {
      refresh();
      toast.success(
        input.approve
          ? t('expenses.approvedDone', { number: e.expenseNumber })
          : t('expenses.rejectedDone', { number: e.expenseNumber }),
      );
      onClose();
    },
  });

  const remove = useMutation({
    mutationFn: () => api(`/expenses/${expense!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast.success(t('expenses.deleted', { number: expense!.expenseNumber }));
      onClose();
    },
  });

  const askApprove = () =>
    confirm({
      title: t('expenses.approveTitle', { number: expense!.expenseNumber }),
      description: t('expenses.approveDescription', { amount: f.money(expense!.amount, 'TZS') }),
      confirmLabel: t('expenses.approve'),
      onConfirm: () =>
        decide.mutateAsync({ approve: true }).catch((err: unknown) => {
          onError(err);
          throw err;
        }),
    });
  const askDelete = () =>
    confirm({
      title: t('expenses.deleteTitle', { number: expense!.expenseNumber }),
      description: t('expenses.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: () =>
        remove.mutateAsync().catch((err: unknown) => {
          onError(err);
          throw err;
        }),
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          {expense ? expense.expenseNumber : t('expenses.add')}
          {expense && <ExpenseStatusBadge status={expense.status} />}
          {linked && (
            <Badge variant="outline">
              <LinkIcon /> {t('expenses.linked')}
            </Badge>
          )}
        </DialogTitle>
        <DialogDescription>
          {approved
            ? t('expenses.approvedBy', {
                name: expense?.approvedBy?.name ?? '—',
                date: f.dateTime(expense?.approvedAt),
              })
            : linked
              ? t('expenses.linkedHint')
              : t('expenses.formDescription')}
        </DialogDescription>
      </DialogHeader>
      {expense?.status === 'REJECTED' && expense.rejectionReason && (
        <p
          role="note"
          className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {t('expenses.rejectedBecause', { reason: expense.rejectionReason })}
        </p>
      )}
      <form id="expense-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <fieldset disabled={!editable} className="grid gap-4">
          <Field
            label={t('expenses.fields.description')}
            htmlFor="exp-description"
            error={errors.description?.message}
            required
          >
            <Input {...form.register('description')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label={t('expenses.fields.category')}
              htmlFor="exp-f-category"
              error={errors.category?.message}
              required
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!editable || linked}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {EXPENSE_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {t(`expenses.category.${c}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <Field
              label={t('expenses.fields.amountTzs')}
              htmlFor="exp-amount"
              error={errors.amount?.message}
              required
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                readOnly={linked}
                aria-readonly={linked || undefined}
                {...form.register('amount')}
              />
            </Field>
            <Field
              label={t('expenses.fields.date')}
              htmlFor="exp-date"
              error={errors.expenseDate?.message}
              required
            >
              <Input type="date" max={today} {...form.register('expenseDate')} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('expenses.fields.branch')}
              htmlFor="exp-f-branch"
              error={errors.branchId?.message}
              hint={allowWorkspace ? t('expenses.branchHint') : undefined}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="branchId"
                  render={({ field }) => (
                    <BranchSelect
                      value={field.value ?? null}
                      onChange={(v) => {
                        field.onChange(v);
                        if (!linked) form.setValue('machineId', null);
                      }}
                      allLabel={allowWorkspace ? t('expenses.workspaceWide') : undefined}
                      disabled={!editable}
                      control={control}
                    />
                  )}
                />
              )}
            </Field>
            {can('machines.view') && (
              <Field
                label={t('expenses.fields.machine')}
                htmlFor="exp-machine"
                error={errors.machineId?.message}
                hint={!branchId ? t('expenses.machineNeedsBranch') : undefined}
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="machineId"
                    render={({ field }) => (
                      <Select
                        value={field.value ?? ALL}
                        onValueChange={(v) => field.onChange(v === ALL ? null : v)}
                        disabled={!editable || linked || !branchId}
                      >
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ALL}>{t('expenses.noMachine')}</SelectItem>
                          {expense?.machine &&
                            !(machines.data ?? []).some((m) => m.id === expense.machine?.id) && (
                              <SelectItem value={expense.machine.id}>
                                {expense.machine.name}
                              </SelectItem>
                            )}
                          {(machines.data ?? []).map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name} ({m.code})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {can('suppliers.view') ? (
              <Field
                label={t('expenses.fields.supplier')}
                htmlFor="exp-supplier"
                error={errors.supplierId?.message}
              >
                {(control) => (
                  <SupplierCombobox
                    value={supplier}
                    control={control}
                    clearable
                    disabled={!editable}
                    placeholder={t('expenses.noSupplier')}
                    onChange={(s) => {
                      setSupplier(s);
                      form.setValue('supplierId', s?.id ?? null);
                    }}
                  />
                )}
              </Field>
            ) : (
              expense?.supplier && (
                <div className="grid gap-1.5">
                  <Label>{t('expenses.fields.supplier')}</Label>
                  <p className="text-sm">{expense.supplier.name}</p>
                </div>
              )
            )}
            <Field
              label={t('expenses.fields.paymentMethod')}
              htmlFor="exp-method"
              error={errors.paymentMethod?.message}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="paymentMethod"
                  render={({ field }) => (
                    <Select
                      value={field.value ?? ALL}
                      onValueChange={(v) => field.onChange(v === ALL ? null : v)}
                      disabled={!editable}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>{t('expenses.notPaidYet')}</SelectItem>
                        {PAYMENT_METHODS.map((m) => (
                          <SelectItem key={m} value={m}>
                            {t(`paymentMethod.${m}`)}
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
            label={t('expenses.fields.reference')}
            htmlFor="exp-reference"
            error={errors.reference?.message}
            hint={t('expenses.referenceHint')}
          >
            <Input {...form.register('reference')} />
          </Field>
          <Field
            label={t('expenses.fields.notes')}
            htmlFor="exp-notes"
            error={errors.notes?.message}
          >
            <Textarea rows={2} {...form.register('notes')} />
          </Field>
          {expense?.submittedBy && (
            <p className="text-muted-foreground text-xs">
              {t('expenses.submittedBy', {
                name: expense.submittedBy.name,
                date: f.dateTime(expense.createdAt),
              })}
            </p>
          )}
        </fieldset>
      </form>
      <DialogFooter className="flex-wrap sm:justify-between">
        {expense && !approved && !linked && can('expenses.delete') ? (
          <Button variant="ghost" className="text-destructive" onClick={askDelete}>
            <Trash2Icon /> {t('common.delete')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onClose}>
            {editable ? t('common.cancel') : t('inventory.close')}
          </Button>
          {expense?.status === 'PENDING' && can('expenses.approve') && (
            <>
              <Button variant="outline" onClick={() => setRejectOpen(true)}>
                <XIcon /> {t('expenses.reject')}
              </Button>
              <Button variant="outline" onClick={askApprove}>
                <CheckIcon /> {t('expenses.approve')}
              </Button>
            </>
          )}
          {editable && (
            <Button type="submit" form="expense-form" loading={save.isPending}>
              {expense ? t('common.saveChanges') : t('expenses.submit')}
            </Button>
          )}
        </div>
      </DialogFooter>
      {expense && (
        <ReasonDialog
          open={rejectOpen}
          onOpenChange={setRejectOpen}
          title={t('expenses.rejectTitle', { number: expense.expenseNumber })}
          description={t('expenses.rejectDescription')}
          label={t('expenses.rejectReason')}
          confirmLabel={t('expenses.reject')}
          destructive
          onConfirm={(reason) => decide.mutateAsync({ approve: false, reason })}
        />
      )}
      {dialog}
    </>
  );
}
