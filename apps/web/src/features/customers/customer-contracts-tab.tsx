import { zodResolver } from '@hookform/resolvers/zod';
import {
  contractInputSchema,
  type ContractDto,
  type ContractInput,
  type CustomerDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BadgeCheckIcon,
  BanIcon,
  FileSignatureIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { EmptyState, ErrorState } from '@/components/common/states';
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
import { useAuth } from '@/features/auth/auth-context';
import { ContractStatusBadge } from '@/features/ops/badges';
import { opsKeys, usePriceLists } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { Detail } from './form-bits';
import { emptyToNull } from './form-utils';

const NONE = '__none';

function emptyContract(): ContractInput {
  return {
    reference: '',
    title: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: null,
    turnaroundHours: 48,
    maxLossRatePct: '0.5',
    minimumMonthlyValue: null,
    priceListId: null,
    notes: '',
  };
}

function toForm(c: ContractDto): ContractInput {
  return {
    reference: c.reference,
    title: c.title,
    startDate: c.startDate,
    endDate: c.endDate,
    turnaroundHours: c.turnaroundHours,
    maxLossRatePct: c.maxLossRatePct,
    minimumMonthlyValue: c.minimumMonthlyValue,
    priceListId: c.priceList?.id ?? null,
    notes: c.notes ?? '',
  };
}

export function CustomerContractsTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = React.useState<ContractDto | 'new' | null>(null);
  const contracts = useQuery({
    queryKey: [...opsKeys.contracts, { customerId: customer.id }],
    queryFn: () =>
      api<{ data: ContractDto[] }>('/contracts', { query: { customerId: customer.id } }).then(
        (r) => r.data,
      ),
    enabled: can('contracts.view'),
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: opsKeys.contracts });
    // The applicable price list follows the active contract.
    void qc.invalidateQueries({ queryKey: [...opsKeys.priceLists, 'quote', customer.id] });
  };

  const setStatus = (c: ContractDto, status: 'ACTIVE' | 'TERMINATED') =>
    confirm({
      title:
        status === 'ACTIVE'
          ? t('contracts.activateTitle', { reference: c.reference })
          : t('contracts.terminateTitle', { reference: c.reference }),
      description:
        status === 'ACTIVE'
          ? t('contracts.activateDescription')
          : t('contracts.terminateDescription'),
      destructive: status === 'TERMINATED',
      confirmLabel: status === 'ACTIVE' ? t('contracts.activate') : t('contracts.terminate'),
      onConfirm: async () => {
        try {
          await api(`/contracts/${c.id}/status`, { method: 'POST', body: { status } });
          refresh();
          toast.success(
            status === 'ACTIVE'
              ? t('contracts.activated', { reference: c.reference })
              : t('contracts.terminated', { reference: c.reference }),
          );
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  const remove = (c: ContractDto) =>
    confirm({
      title: t('contracts.deleteTitle', { reference: c.reference }),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/contracts/${c.id}`, { method: 'DELETE' });
          refresh();
          toast.success(t('contracts.deleted', { reference: c.reference }));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  if (!can('contracts.view')) {
    return (
      <Card className="p-5">
        <p className="text-muted-foreground text-sm">{t('contracts.noAccess')}</p>
      </Card>
    );
  }

  const canEdit = (c: ContractDto) =>
    can('contracts.edit') &&
    (c.status === 'DRAFT' || (c.status === 'ACTIVE' && can('contracts.approve')));

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('contracts.description')}</p>
        {can('contracts.create') && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <PlusIcon /> {t('contracts.add')}
          </Button>
        )}
      </div>
      {contracts.isPending ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : contracts.isError ? (
        <ErrorState
          error={contracts.error}
          onRetry={() => void contracts.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : contracts.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileSignatureIcon}
            title={t('contracts.empty')}
            description={t('contracts.emptyDescription')}
          />
        </Card>
      ) : (
        <ul className="grid gap-3">
          {contracts.data.map((c) => (
            <li key={c.id}>
              <Card className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="font-mono text-xs">{c.reference}</span>
                      {c.title}
                      <ContractStatusBadge status={c.status} />
                    </p>
                    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
                      <Detail label={t('contracts.fields.period')}>
                        {c.endDate
                          ? t('contracts.periodRange', {
                              from: f.date(c.startDate),
                              to: f.date(c.endDate),
                            })
                          : t('contracts.periodOpen', { from: f.date(c.startDate) })}
                      </Detail>
                      <Detail label={t('contracts.fields.turnaroundHours')}>
                        {t('contracts.hours', { count: c.turnaroundHours })}
                      </Detail>
                      <Detail label={t('contracts.fields.maxLossRatePct')}>
                        {c.maxLossRatePct}%
                      </Detail>
                      <Detail label={t('contracts.fields.minimumMonthlyValue')}>
                        {c.minimumMonthlyValue
                          ? f.money(c.minimumMonthlyValue, customer.currency)
                          : '—'}
                      </Detail>
                      <Detail label={t('contracts.fields.priceList')}>
                        {c.priceList ? (
                          can('pricing.view') ? (
                            <Link
                              className="text-primary hover:underline"
                              to={`/catalog/price-lists/${c.priceList.id}`}
                            >
                              {c.priceList.name}
                            </Link>
                          ) : (
                            c.priceList.name
                          )
                        ) : (
                          t('contracts.standardPrices')
                        )}
                      </Detail>
                      {c.approvedAt && (
                        <Detail label={t('contracts.fields.approvedAt')}>
                          {f.date(c.approvedAt)}
                        </Detail>
                      )}
                    </dl>
                    {c.notes && (
                      <p className="text-muted-foreground mt-3 whitespace-pre-line text-sm">
                        {c.notes}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1">
                    {c.status === 'DRAFT' && can('contracts.approve') && (
                      <Button size="sm" variant="outline" onClick={() => setStatus(c, 'ACTIVE')}>
                        <BadgeCheckIcon /> {t('contracts.activate')}
                      </Button>
                    )}
                    {c.status === 'ACTIVE' && can('contracts.approve') && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setStatus(c, 'TERMINATED')}
                      >
                        <BanIcon /> {t('contracts.terminate')}
                      </Button>
                    )}
                    {canEdit(c) && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('contracts.editNamed', { reference: c.reference })}
                        onClick={() => setEditing(c)}
                      >
                        <PencilIcon />
                      </Button>
                    )}
                    {c.status === 'DRAFT' && can('contracts.delete') && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('contracts.deleteNamed', { reference: c.reference })}
                        onClick={() => remove(c)}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ContractDialog
        customer={customer}
        contract={editing}
        onClose={() => setEditing(null)}
        onSaved={refresh}
      />
      {dialog}
    </>
  );
}

function ContractDialog({
  customer,
  contract,
  onClose,
  onSaved,
}: {
  customer: CustomerDto;
  contract: ContractDto | 'new' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const priceLists = usePriceLists();
  const form = useForm<ContractInput>({
    resolver: zodResolver(contractInputSchema),
    defaultValues: emptyContract(),
  });
  const { errors } = form.formState;
  const isNew = contract === 'new';

  React.useEffect(() => {
    if (contract) form.reset(contract === 'new' ? emptyContract() : toForm(contract));
  }, [contract, form]);

  // A contract may use a general list or one of this customer's lists, in its currency.
  const eligible = (priceLists.data ?? []).filter(
    (p) =>
      p.currency === customer.currency &&
      (!p.customer || p.customer.id === customer.id) &&
      (p.isActive || p.id === form.getValues('priceListId')),
  );

  const save = useMutation({
    mutationFn: (values: ContractInput) =>
      contract && contract !== 'new'
        ? api<ContractDto>(`/contracts/${contract.id}`, { method: 'PATCH', body: values })
        : api<ContractDto>(`/customers/${customer.id}/contracts`, {
            method: 'POST',
            body: values,
          }),
    onSuccess: (saved) => {
      onSaved();
      toast.success(t('contracts.saved', { reference: saved.reference }));
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CONTRACT_REFERENCE_TAKEN')
        form.setError('reference', { message: err.message });
      else showApiError(err, form);
    },
  });

  return (
    <Dialog open={Boolean(contract)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isNew ? t('contracts.add') : t('contracts.edit')}</DialogTitle>
          <DialogDescription>{t('contracts.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="contract-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('contracts.fields.reference')}
            htmlFor="ctr-ref"
            error={errors.reference?.message}
            required
          >
            <Input autoComplete="off" {...form.register('reference')} />
          </Field>
          <Field
            label={t('contracts.fields.title')}
            htmlFor="ctr-title"
            error={errors.title?.message}
            required
          >
            <Input {...form.register('title')} />
          </Field>
          <Field
            label={t('contracts.fields.startDate')}
            htmlFor="ctr-start"
            error={errors.startDate?.message}
            required
          >
            <Input type="date" {...form.register('startDate')} />
          </Field>
          <Field
            label={t('contracts.fields.endDate')}
            htmlFor="ctr-end"
            error={errors.endDate?.message}
            hint={t('contracts.endDateHint')}
          >
            <Input type="date" {...form.register('endDate', { setValueAs: emptyToNull })} />
          </Field>
          <Field
            label={t('contracts.fields.turnaroundHours')}
            htmlFor="ctr-tat"
            error={errors.turnaroundHours?.message}
            hint={t('contracts.turnaroundHint')}
          >
            <Input
              type="number"
              min={1}
              max={720}
              inputMode="numeric"
              {...form.register('turnaroundHours', { valueAsNumber: true })}
            />
          </Field>
          <Field
            label={t('contracts.fields.maxLossRatePct')}
            htmlFor="ctr-loss"
            error={errors.maxLossRatePct?.message}
            hint={t('contracts.maxLossHint')}
          >
            <Input inputMode="decimal" {...form.register('maxLossRatePct')} />
          </Field>
          <Field
            label={t('contracts.fields.minimumMonthlyValue')}
            htmlFor="ctr-min"
            error={errors.minimumMonthlyValue?.message}
            hint={t('contracts.minimumHint', { currency: customer.currency })}
          >
            <Input
              inputMode="decimal"
              {...form.register('minimumMonthlyValue', { setValueAs: emptyToNull })}
            />
          </Field>
          {can('pricing.view') && (
            <Field
              label={t('contracts.fields.priceList')}
              htmlFor="ctr-pl"
              error={errors.priceListId?.message}
              hint={t('contracts.priceListHint')}
            >
              {(control) => (
                <Controller
                  control={form.control}
                  name="priceListId"
                  render={({ field }) => (
                    <Select
                      value={field.value ?? NONE}
                      onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>{t('contracts.standardPrices')}</SelectItem>
                        {eligible.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
          )}
          <Field
            label={t('contracts.fields.notes')}
            htmlFor="ctr-notes"
            error={errors.notes?.message}
            className="sm:col-span-2"
          >
            <Textarea rows={3} {...form.register('notes')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="contract-form" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
