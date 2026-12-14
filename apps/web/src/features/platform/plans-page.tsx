import { zodResolver } from '@hookform/resolvers/zod';
import {
  TENANT_FEATURES,
  planCreateSchema,
  type PlanCreateInput,
  type PlatformPlanDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PackageIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import { PageSkeleton, showPlatformError } from './platform-ui';
import { usePlans } from './tenants-page';

const emptyFeatures = Object.fromEntries(
  TENANT_FEATURES.map((f) => [f, false]),
) as PlanCreateInput['features'];

function toForm(plan: PlatformPlanDto | null): PlanCreateInput {
  return plan
    ? {
        code: plan.code,
        name: plan.name,
        description: plan.description ?? '',
        monthlyPrice: plan.monthlyPrice,
        currency: plan.currency,
        maxUsers: plan.maxUsers,
        maxBranches: plan.maxBranches,
        features: { ...emptyFeatures, ...plan.features },
        isPublic: plan.isPublic,
        isActive: plan.isActive,
        sortOrder: plan.sortOrder,
      }
    : {
        code: '',
        name: '',
        description: '',
        monthlyPrice: '',
        currency: 'TZS',
        maxUsers: 5,
        maxBranches: 1,
        features: emptyFeatures,
        isPublic: true,
        isActive: true,
        sortOrder: 0,
      };
}

function PlanDialog({
  plan,
  open,
  onClose,
}: {
  plan: PlatformPlanDto | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<PlanCreateInput>({
    resolver: zodResolver(planCreateSchema),
    defaultValues: toForm(plan),
  });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (open) form.reset(toForm(plan));
  }, [open, plan, form]);
  const save = useMutation({
    mutationFn: (v: PlanCreateInput) => {
      if (!plan) return platformApi<PlatformPlanDto>('/plans', { method: 'POST', body: v });
      const { code: _code, ...rest } = v;
      return platformApi<PlatformPlanDto>(`/plans/${plan.id}`, { method: 'PATCH', body: rest });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'plans'] });
      toast.success(plan ? t('platform.plans.updated') : t('platform.plans.created'));
      onClose();
    },
    onError: (err) => showPlatformError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {plan ? t('platform.plans.editTitle') : t('platform.plans.newTitle')}
          </DialogTitle>
          <DialogDescription>{t('platform.plans.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="platform-plan"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) =>
            save.mutate({ ...v, description: v.description ? v.description : null }),
          )}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('platform.plans.code')}
              htmlFor="plan-code"
              error={errors.code?.message}
              hint={plan ? t('platform.plans.codeFixed') : t('platform.plans.codeHint')}
              required
            >
              <Input
                maxLength={40}
                disabled={Boolean(plan)}
                className="font-mono"
                {...form.register('code')}
              />
            </Field>
            <Field
              label={t('platform.plans.name')}
              htmlFor="plan-name"
              error={errors.name?.message}
              required
            >
              <Input maxLength={80} {...form.register('name')} />
            </Field>
          </div>
          <Field
            label={t('platform.plans.descriptionField')}
            htmlFor="plan-description"
            error={errors.description?.message}
          >
            <Textarea rows={2} maxLength={255} {...form.register('description')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
            <Field
              label={t('platform.plans.monthlyPrice')}
              htmlFor="plan-price"
              error={errors.monthlyPrice?.message}
              required
            >
              <Input inputMode="decimal" {...form.register('monthlyPrice')} />
            </Field>
            <Field
              label={t('platform.payment.currency')}
              htmlFor="plan-currency"
              error={errors.currency?.message}
              required
            >
              <Input maxLength={3} className="uppercase" {...form.register('currency')} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label={t('platform.limits.maxUsers')}
              htmlFor="plan-users"
              error={errors.maxUsers?.message}
              required
            >
              <Input
                type="number"
                min={1}
                {...form.register('maxUsers', { valueAsNumber: true })}
              />
            </Field>
            <Field
              label={t('platform.limits.maxBranches')}
              htmlFor="plan-branches"
              error={errors.maxBranches?.message}
              required
            >
              <Input
                type="number"
                min={1}
                {...form.register('maxBranches', { valueAsNumber: true })}
              />
            </Field>
            <Field
              label={t('platform.plans.sortOrder')}
              htmlFor="plan-sort"
              error={errors.sortOrder?.message}
            >
              <Input
                type="number"
                min={0}
                {...form.register('sortOrder', { valueAsNumber: true })}
              />
            </Field>
          </div>
          <fieldset className="grid gap-2 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">{t('platform.features.title')}</legend>
            {TENANT_FEATURES.map((feature) => (
              <Controller
                key={feature}
                control={form.control}
                name={`features.${feature}`}
                render={({ field }) => (
                  <label className="flex items-center justify-between gap-3 text-sm">
                    {t(`billing.features.${feature}.name`)}
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </label>
                )}
              />
            ))}
          </fieldset>
          <div className="grid gap-2">
            <Controller
              control={form.control}
              name="isPublic"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {t('platform.plans.isPublic')}
                    <span className="text-muted-foreground block text-xs">
                      {t('platform.plans.isPublicHint')}
                    </span>
                  </span>
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                </label>
              )}
            />
            <Controller
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {t('platform.plans.isActive')}
                    <span className="text-muted-foreground block text-xs">
                      {t('platform.plans.isActiveHint')}
                    </span>
                  </span>
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                </label>
              )}
            />
          </div>
          {plan && plan.activeSubscriptions > 0 && (
            <p className="text-muted-foreground text-xs">
              {t('platform.plans.changeAffects', { count: plan.activeSubscriptions })}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-plan" loading={save.isPending}>
            {plan ? t('common.saveChanges') : t('platform.plans.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlansPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = usePlatformAuth();
  const manage = can('plans.manage');
  const plans = usePlans();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = React.useState<PlatformPlanDto | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => platformApi<void>(`/plans/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'plans'] });
      toast.success(t('platform.plans.deleted'));
    },
    onError: (err) => showPlatformError(err),
  });

  return (
    <>
      <PageHeader
        title={t('platform.plans.title')}
        description={t('platform.plans.description')}
        actions={
          manage && (
            <Button onClick={() => setEditing('new')}>
              <PlusIcon /> {t('platform.plans.new')}
            </Button>
          )
        }
      />
      {plans.isPending ? (
        <PageSkeleton />
      ) : plans.isError ? (
        <ErrorState
          error={plans.error}
          onRetry={() => void plans.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : plans.data.length === 0 ? (
        <Card>
          <EmptyState icon={PackageIcon} title={t('platform.plans.empty')} />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {plans.data.map((p) => (
            <Card key={p.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-semibold">{p.name}</h2>
                  <code className="text-muted-foreground text-xs">{p.code}</code>
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  {!p.isActive && <Badge variant="secondary">{t('platform.plans.inactive')}</Badge>}
                  {!p.isPublic && <Badge variant="outline">{t('platform.plans.hidden')}</Badge>}
                </div>
              </div>
              <div className="tabular text-xl font-semibold">
                {f.money(p.monthlyPrice, p.currency)}
                <span className="text-muted-foreground text-sm font-normal">
                  {t('platform.perMonth')}
                </span>
              </div>
              {p.description && <p className="text-muted-foreground text-sm">{p.description}</p>}
              <ul className="text-sm">
                <li>{t('billing.plans.users', { count: p.maxUsers })}</li>
                <li>{t('billing.plans.branches', { count: p.maxBranches })}</li>
                {TENANT_FEATURES.filter((feature) => p.features[feature]).map((feature) => (
                  <li key={feature}>{t(`billing.features.${feature}.name`)}</li>
                ))}
              </ul>
              <p className="text-muted-foreground mt-auto text-xs">
                {t('platform.plans.subscriptions', { count: p.activeSubscriptions })}
              </p>
              {manage && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(p)}>
                    <PencilIcon /> {t('platform.plans.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      confirm({
                        title: t('platform.plans.deleteTitle', { name: p.name }),
                        description: t('platform.plans.deleteDescription'),
                        confirmLabel: t('common.delete'),
                        destructive: true,
                        onConfirm: () => remove.mutateAsync(p.id),
                      })
                    }
                  >
                    <Trash2Icon /> {t('common.delete')}
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <PlanDialog
        plan={editing && editing !== 'new' ? editing : null}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      {dialog}
    </>
  );
}
