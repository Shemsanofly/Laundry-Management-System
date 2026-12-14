import { zodResolver } from '@hookform/resolvers/zod';
import {
  SUBSCRIPTION_ACCESS_LEVELS,
  TENANT_STATUSES,
  platformOnboardSchema,
  type Paginated,
  type PlatformOnboardInput,
  type PlatformOnboardResponse,
  type PlatformPlanDto,
  type PlatformTenantRow,
} from '@linenflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangleIcon, CopyIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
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
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import { AccessBadge, TenantStatusBadge, showPlatformError } from './platform-ui';

const ALL = '__all';

export function usePlans(enabled = true) {
  return useQuery({
    queryKey: ['platform', 'plans'],
    queryFn: ({ signal }) => platformApi<{ data: PlatformPlanDto[] }>('/plans', { signal }),
    select: (r) => r.data,
    enabled,
  });
}

/** Lowercase, hyphenated workspace address from a name. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/** A link that is shown once (it cannot be fetched again), with a copy button. */
export function OneTimeLink({ url, expiresAt }: { url: string; expiresAt: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <div className="border-warning/40 bg-warning/10 grid gap-2 rounded-md border p-3 text-sm">
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangleIcon className="text-warning mt-0.5 size-4 shrink-0" />
        {t('platform.ownerLink.shownOnce')}
      </p>
      <div className="flex gap-2">
        <Input
          readOnly
          value={url}
          aria-label={t('platform.ownerLink.link')}
          className="font-mono text-xs"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('common.copy')}
          onClick={() =>
            void navigator.clipboard
              .writeText(url)
              .then(() => toast.success(t('common.copied')))
              .catch(() => toast.error(t('errors.generic')))
          }
        >
          <CopyIcon />
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        {t('platform.ownerLink.expires', { time: f.dateTime(expiresAt) })}
      </p>
    </div>
  );
}

type OnboardForm = z.input<typeof platformOnboardSchema>;

function OnboardDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = usePlatformAuth();
  // Starting on a paid period is a billing decision (the API refuses it otherwise).
  const canStartPaid = can('subscriptions.manage');
  const plans = usePlans(open);
  const [result, setResult] = React.useState<PlatformOnboardResponse | null>(null);
  const slugTouched = React.useRef(false);
  const form = useForm<OnboardForm>({
    resolver: zodResolver(platformOnboardSchema),
    defaultValues: {
      name: '',
      slug: '',
      planCode: '',
      start: 'TRIAL',
      trialDays: 14,
      periodMonths: 1,
      owner: { name: '', email: '', phone: '' },
    },
  });
  const { errors } = form.formState;
  const start = form.watch('start');
  React.useEffect(() => {
    if (!open) return;
    form.reset();
    slugTouched.current = false;
    setResult(null);
  }, [open, form]);

  const onboard = useMutation({
    mutationFn: (body: PlatformOnboardInput) =>
      platformApi<PlatformOnboardResponse>('/tenants', { method: 'POST', body }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['platform'] });
      toast.success(t('platform.onboard.created', { name: res.tenant.name }));
      setResult(res);
    },
    onError: (err) => showPlatformError(err, form),
  });

  const activePlans = plans.data?.filter((p) => p.isActive) ?? [];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !onboard.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('platform.onboard.title')}</DialogTitle>
          <DialogDescription>{t('platform.onboard.description')}</DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="grid gap-3 text-sm">
            <p>
              {result.emailed
                ? t('platform.onboard.emailed', { email: result.owner.email })
                : t('platform.onboard.notEmailed', { email: result.owner.email })}
            </p>
            {result.passwordSetUrl && (
              <OneTimeLink url={result.passwordSetUrl} expiresAt={result.passwordSetExpiresAt} />
            )}
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t('platform.close')}
              </Button>
              <Button asChild>
                <Link to={`/platform/tenants/${result.tenant.id}`}>
                  {t('platform.onboard.open')}
                </Link>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <>
            <form
              id="platform-onboard"
              noValidate
              className="grid gap-4"
              onSubmit={form.handleSubmit((v) =>
                onboard.mutate({
                  ...v,
                  trialDays: v.start === 'TRIAL' ? v.trialDays : undefined,
                  periodMonths: v.start === 'ACTIVE' ? v.periodMonths : undefined,
                }),
              )}
            >
              <Field
                label={t('platform.onboard.name')}
                htmlFor="ob-name"
                error={errors.name?.message}
                required
              >
                <Input
                  maxLength={120}
                  {...form.register('name', {
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                      if (!slugTouched.current) form.setValue('slug', slugify(e.target.value));
                    },
                  })}
                />
              </Field>
              <Field
                label={t('platform.onboard.slug')}
                htmlFor="ob-slug"
                error={errors.slug?.message}
                hint={t('platform.onboard.slugHint')}
                required
              >
                <Input
                  maxLength={40}
                  autoCapitalize="none"
                  spellCheck={false}
                  {...form.register('slug', {
                    onChange: () => {
                      slugTouched.current = true;
                    },
                  })}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label={t('platform.onboard.plan')}
                  htmlFor="ob-plan"
                  error={errors.planCode?.message}
                  required
                >
                  {(control) => (
                    <Controller
                      control={form.control}
                      name="planCode"
                      render={({ field }) => (
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger {...control}>
                            <SelectValue placeholder={t('platform.onboard.choosePlan')} />
                          </SelectTrigger>
                          <SelectContent>
                            {activePlans.map((p) => (
                              <SelectItem key={p.code} value={p.code}>
                                {p.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  )}
                </Field>
                <Field label={t('platform.onboard.start')} htmlFor="ob-start" required>
                  {(control) => (
                    <Controller
                      control={form.control}
                      name="start"
                      render={({ field }) => (
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger {...control}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="TRIAL">
                              {t('platform.onboard.startTrial')}
                            </SelectItem>
                            {canStartPaid && (
                              <SelectItem value="ACTIVE">
                                {t('platform.onboard.startActive')}
                              </SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  )}
                </Field>
              </div>
              {start === 'TRIAL' ? (
                <Field
                  label={t('platform.onboard.trialDays')}
                  htmlFor="ob-trial"
                  error={errors.trialDays?.message}
                  required
                >
                  <Input
                    type="number"
                    min={1}
                    max={90}
                    {...form.register('trialDays', { valueAsNumber: true })}
                  />
                </Field>
              ) : (
                <Field
                  label={t('platform.onboard.periodMonths')}
                  htmlFor="ob-months"
                  error={errors.periodMonths?.message}
                  hint={t('platform.onboard.periodHint')}
                  required
                >
                  <Input
                    type="number"
                    min={1}
                    max={24}
                    {...form.register('periodMonths', { valueAsNumber: true })}
                  />
                </Field>
              )}
              <fieldset className="grid gap-4 rounded-md border p-3">
                <legend className="px-1 text-sm font-medium">{t('platform.onboard.owner')}</legend>
                <Field
                  label={t('platform.onboard.ownerName')}
                  htmlFor="ob-owner-name"
                  error={errors.owner?.name?.message}
                  required
                >
                  <Input maxLength={120} {...form.register('owner.name')} />
                </Field>
                <Field
                  label={t('platform.onboard.ownerEmail')}
                  htmlFor="ob-owner-email"
                  error={errors.owner?.email?.message}
                  hint={t('platform.onboard.ownerEmailHint')}
                  required
                >
                  <Input type="email" {...form.register('owner.email')} />
                </Field>
                <Field
                  label={t('platform.onboard.ownerPhone')}
                  htmlFor="ob-owner-phone"
                  error={errors.owner?.phone?.message}
                >
                  <Input type="tel" {...form.register('owner.phone')} />
                </Field>
              </fieldset>
            </form>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={onboard.isPending}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" form="platform-onboard" loading={onboard.isPending}>
                {t('platform.onboard.submit')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TenantsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = usePlatformAuth();
  const plans = usePlans();
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim(), 300);
  const [status, setStatus] = React.useState<string>(ALL);
  const [planId, setPlanId] = React.useState<string>(ALL);
  const [access, setAccess] = React.useState<string>(ALL);
  const [page, setPage] = React.useState(1);
  const [onboarding, setOnboarding] = React.useState(false);
  React.useEffect(() => setPage(1), [debounced, status, planId, access]);

  const query = useQuery({
    queryKey: ['platform', 'tenants', { debounced, status, planId, access, page }],
    queryFn: ({ signal }) =>
      platformApi<Paginated<PlatformTenantRow>>('/tenants', {
        signal,
        query: {
          search: debounced || undefined,
          status: status === ALL ? undefined : status,
          planId: planId === ALL ? undefined : planId,
          access: access === ALL ? undefined : access,
          page,
          pageSize: 25,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const columns = React.useMemo<ColumnDef<PlatformTenantRow, unknown>[]>(
    () => [
      {
        id: 'name',
        header: t('platform.tenants.workspace'),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{r.name}</div>
            <div className="text-muted-foreground truncate font-mono text-xs">{r.slug}</div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('platform.tenants.status'),
        cell: ({ row }) => <TenantStatusBadge status={row.original.status} />,
      },
      {
        id: 'plan',
        header: t('platform.tenants.plan'),
        cell: ({ row: { original: r } }) => (
          <div className="flex flex-col gap-0.5">
            <span>{r.plan?.name ?? t('platform.noPlan')}</span>
            {r.subscription && <AccessBadge access={r.subscription.access} />}
          </div>
        ),
      },
      {
        id: 'users',
        header: t('platform.tenants.usersBranches'),
        cell: ({ row }) => (
          <span className="tabular">
            {f.number(row.original.users)} / {f.number(row.original.branches)}
          </span>
        ),
      },
      {
        id: 'activity',
        header: t('platform.tenants.lastActivity'),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {row.original.lastActivityAt
              ? f.relative(row.original.lastActivityAt)
              : t('platform.never')}
          </span>
        ),
      },
      {
        id: 'created',
        header: t('platform.tenants.created'),
        cell: ({ row }) => <span className="text-xs">{f.date(row.original.createdAt)}</span>,
      },
    ],
    [t, f],
  );

  const filtersActive = Boolean(search) || status !== ALL || planId !== ALL || access !== ALL;

  return (
    <>
      <PageHeader
        title={t('platform.tenants.title')}
        description={t('platform.tenants.description')}
        actions={
          can('tenants.manage') && (
            <Button onClick={() => setOnboarding(true)}>
              <PlusIcon /> {t('platform.onboard.action')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col flex-wrap gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-60">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('platform.tenants.search')}
            aria-label={t('platform.tenants.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="sm:w-40" aria-label={t('platform.tenants.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.anyStatus')}</SelectItem>
            {TENANT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`platform.tenantStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={access} onValueChange={setAccess}>
          <SelectTrigger className="sm:w-40" aria-label={t('platform.tenants.access')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.tenants.anyAccess')}</SelectItem>
            {SUBSCRIPTION_ACCESS_LEVELS.map((a) => (
              <SelectItem key={a} value={a}>
                {t(`platform.access.${a}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={planId} onValueChange={setPlanId}>
          <SelectTrigger className="sm:w-44" aria-label={t('platform.tenants.plan')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('platform.tenants.anyPlan')}</SelectItem>
            {plans.data?.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filtersActive && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch('');
              setStatus(ALL);
              setPlanId(ALL);
              setAccess(ALL);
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
          onRowClick={(r) => void navigate(`/platform/tenants/${r.id}`)}
          empty={
            <EmptyState
              title={filtersActive ? t('platform.tenants.noMatch') : t('platform.tenants.empty')}
              description={filtersActive ? t('common.tryDifferentFilters') : undefined}
            />
          }
        />
      )}
      <OnboardDialog open={onboarding} onClose={() => setOnboarding(false)} />
    </>
  );
}
