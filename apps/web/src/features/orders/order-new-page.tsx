import { zodResolver } from '@hookform/resolvers/zod';
import {
  ORDER_PRIORITIES,
  orderCreateSchema,
  type CustomerDto,
  type OrderDetailDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useBranches } from '@/features/admin-queries';
import { useAuth, useSession } from '@/features/auth/auth-context';
import {
  invalidateOperations,
  opsKeys,
  useLinenCategories,
  useServices,
} from '@/features/ops/queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { CustomerCombobox, type CustomerChoice } from './customer-combobox';
import { useCustomerLocations, usePriceQuote, wallTimeToIso } from './order-helpers';
import { emptyItem, linePrice, type ItemsForm } from './order-items';
import { OrderItemsEditor } from './order-items-editor';

type FormValues = z.input<typeof orderCreateSchema>;

const NO_LOCATION = '__none';

export function OrderNewPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { can } = useAuth();
  const { tenant } = useSession();
  const tz = tenant.settings.timezone;
  const services = useServices();
  const categories = useLinenCategories();
  const branches = useBranches();
  const activeBranches = React.useMemo(
    () => (branches.data ?? []).filter((b) => b.isActive),
    [branches.data],
  );
  const [customer, setCustomer] = React.useState<CustomerChoice | null>(null);
  const [collectionAt, setCollectionAt] = React.useState('');
  const [dueAt, setDueAt] = React.useState('');
  const [timeError, setTimeError] = React.useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(orderCreateSchema),
    defaultValues: {
      customerId: '',
      branchId: '',
      locationId: null,
      initialStatus: 'SCHEDULED_COLLECTION',
      priority: 'NORMAL',
      isExpress: false,
      customerReference: '',
      notes: '',
      items: [emptyItem()],
    },
  });
  const { errors } = form.formState;

  // Preselect a customer passed in the URL (e.g. from the customer page).
  const presetId = params.get('customerId');
  const preset = useQuery({
    queryKey: opsKeys.customer(presetId ?? ''),
    queryFn: () => api<CustomerDto>(`/customers/${presetId}`),
    enabled: Boolean(presetId) && can('customers.view'),
  });
  React.useEffect(() => {
    if (preset.data && !customer) {
      const c = { id: preset.data.id, code: preset.data.code, name: preset.data.name };
      setCustomer(c);
      form.setValue('customerId', c.id, { shouldValidate: false });
    }
  }, [preset.data, customer, form]);

  React.useEffect(() => {
    if (!form.getValues('branchId') && activeBranches.length) {
      form.setValue('branchId', activeBranches[0]!.id);
    }
  }, [activeBranches, form]);

  const locations = useCustomerLocations(customer?.id);
  React.useEffect(() => {
    const def = locations.data?.find((l) => l.isDefault && l.isActive);
    form.setValue('locationId', def?.id ?? null);
  }, [locations.data, form]);

  const quote = usePriceQuote(customer?.id);
  const isExpress = useWatch({ control: form.control, name: 'isExpress' }) ?? false;
  const initialStatus = useWatch({ control: form.control, name: 'initialStatus' });
  const items = useWatch({ control: form.control, name: 'items' });
  const unpriced =
    Boolean(customer && quote.data) &&
    (items ?? []).some(
      (r) => r.serviceId && r.linenCategoryId && !linePrice(r, quote.data, categories.data, false),
    );

  const create = useMutation({
    mutationFn: (body: FormValues) => api<OrderDetailDto>('/orders', { method: 'POST', body }),
    onSuccess: (order) => {
      invalidateOperations(qc);
      toast.success(t('orders.created', { number: order.orderNumber }));
      navigate(`/orders/${order.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && (err.code === 'NO_PRICE' || err.code === 'NO_PRICE_LIST')) {
        form.setError('items', { type: 'server', message: err.message });
        return;
      }
      showApiError(err, form);
    },
  });

  const submit = form.handleSubmit((values) => {
    setTimeError(null);
    let collectionDate: string | null = null;
    let due: string | null = null;
    if (values.initialStatus === 'SCHEDULED_COLLECTION' && collectionAt) {
      collectionDate = wallTimeToIso(collectionAt, tz);
      if (!collectionDate) return setTimeError(t('orders.invalidDateTime'));
    }
    if (dueAt) {
      due = wallTimeToIso(dueAt, tz);
      if (!due) return setTimeError(t('orders.invalidDateTime'));
    }
    create.mutate({
      ...values,
      collectionDate,
      dueAt: due,
      customerReference: values.customerReference || null,
      notes: values.notes || null,
    });
  });

  const servicesReady = services.data && categories.data;

  return (
    <>
      <PageHeader
        title={t('orders.newTitle')}
        description={t('orders.newDescription')}
        actions={
          <Button asChild variant="ghost">
            <Link to="/orders">
              <ArrowLeftIcon /> {t('common.back')}
            </Link>
          </Button>
        }
      />
      <form noValidate onSubmit={submit} className="grid gap-6 lg:grid-cols-3">
        <div className="grid gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.customer')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('orders.fields.customer')}
                htmlFor="o-customer"
                error={errors.customerId?.message}
                required
                className="sm:col-span-2"
              >
                {(control) => (
                  <CustomerCombobox
                    {...control}
                    value={customer}
                    onChange={(c) => {
                      setCustomer(c);
                      form.setValue('customerId', c?.id ?? '', { shouldValidate: true });
                    }}
                  />
                )}
              </Field>
              <Field
                label={t('orders.fields.location')}
                htmlFor="o-location"
                error={errors.locationId?.message}
              >
                {(control) => (
                  <Controller
                    control={form.control}
                    name="locationId"
                    render={({ field }) => (
                      <Select
                        value={field.value ?? NO_LOCATION}
                        onValueChange={(v) => field.onChange(v === NO_LOCATION ? null : v)}
                        disabled={!customer}
                      >
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_LOCATION}>{t('orders.noLocation')}</SelectItem>
                          {locations.data
                            ?.filter((l) => l.isActive)
                            .map((l) => (
                              <SelectItem key={l.id} value={l.id}>
                                {l.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
              <Field
                label={t('orders.fields.branch')}
                htmlFor="o-branch"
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
                          <SelectValue placeholder={t('orders.pickBranch')} />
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
              <Field
                label={t('orders.fields.customerReference')}
                htmlFor="o-ref"
                error={errors.customerReference?.message}
                hint={t('orders.customerReferenceHint')}
              >
                <Input {...form.register('customerReference')} />
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.items')}</CardTitle>
              <CardDescription>
                {quote.data?.priceList
                  ? t('orders.priceListUsed', {
                      name: quote.data.priceList.name,
                      currency: quote.data.priceList.currency,
                    })
                  : t('orders.itemsDescription')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {servicesReady ? (
                <OrderItemsEditor
                  control={form.control as unknown as Control<ItemsForm>}
                  register={form.register as never}
                  errors={errors as never}
                  services={services.data!.filter((s) => s.isActive)}
                  categories={categories.data!.filter((c) => c.isActive)}
                  quote={customer ? quote.data : undefined}
                  isExpress={isExpress}
                  currency={quote.data?.priceList?.currency}
                />
              ) : (
                <p className="text-muted-foreground text-sm">{t('common.loading')}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('orders.sections.schedule')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <Field label={t('orders.fields.start')} htmlFor="o-start">
                {(control) => (
                  <Controller
                    control={form.control}
                    name="initialStatus"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger {...control}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SCHEDULED_COLLECTION">
                            {t('orders.startCollection')}
                          </SelectItem>
                          {can('linen_tracking.create') && (
                            <SelectItem value="RECEIVED">{t('orders.startDropOff')}</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
              {initialStatus === 'RECEIVED' && (
                <p className="text-muted-foreground text-xs">{t('orders.dropOffHint')}</p>
              )}
              {initialStatus !== 'RECEIVED' && (
                <Field
                  label={t('orders.fields.collectionDate')}
                  htmlFor="o-collection"
                  hint={t('orders.timeZoneHint', { zone: tz })}
                >
                  <Input
                    type="datetime-local"
                    value={collectionAt}
                    onChange={(e) => setCollectionAt(e.target.value)}
                  />
                </Field>
              )}
              <Field
                label={t('orders.fields.dueAt')}
                htmlFor="o-due"
                hint={t('orders.dueHint')}
                error={timeError ?? errors.dueAt?.message}
              >
                <Input
                  type="datetime-local"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
              </Field>
              <Field label={t('orders.fields.priority')} htmlFor="o-priority">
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
              <Controller
                control={form.control}
                name="isExpress"
                render={({ field }) => (
                  <label className="flex items-start justify-between gap-3 text-sm">
                    <span>
                      <span className="font-medium">{t('orders.fields.express')}</span>
                      <span className="text-muted-foreground block text-xs">
                        {t('orders.expressHint')}
                      </span>
                    </span>
                    <Switch checked={field.value ?? false} onCheckedChange={field.onChange} />
                  </label>
                )}
              />
              <Field
                label={t('orders.fields.notes')}
                htmlFor="o-notes"
                error={errors.notes?.message}
              >
                <Textarea rows={3} {...form.register('notes')} />
              </Field>
            </CardContent>
          </Card>
          <div className="flex gap-2">
            <Button asChild variant="outline" className="flex-1">
              <Link to="/orders">{t('common.cancel')}</Link>
            </Button>
            <Button
              type="submit"
              className="flex-1"
              loading={create.isPending}
              disabled={unpriced || (Boolean(customer) && quote.isSuccess && !quote.data.priceList)}
            >
              {t('orders.create')}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
