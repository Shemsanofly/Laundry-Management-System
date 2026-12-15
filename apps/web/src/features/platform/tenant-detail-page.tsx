import { zodResolver } from '@hookform/resolvers/zod';
import {
  TENANT_FEATURES,
  operatorReasonSchema,
  type Paginated,
  type PlatformAuditEntryDto,
  type PlatformOnboardResponse,
  type PlatformSupportTicketDto,
  type PlatformTenantDetail,
  type TenantFeature,
} from '@linenflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  ArrowLeftIcon,
  BanIcon,
  KeyRoundIcon,
  LifeBuoyIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  SearchIcon,
} from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { auditActionLabel } from '@/features/audit/audit-labels';
import { useDebounce } from '@/hooks/use-debounce';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError } from '@/lib/api';
import { platformApi } from '@/lib/platform-api';
import { usePlatformAuth } from './platform-auth';
import {
  AccessBadge,
  DetailRow,
  PageSkeleton,
  ReasonDialog,
  Section,
  Stat,
  SubscriptionStatusBadge,
  TenantStatusBadge,
  TicketPriorityBadge,
  TicketStatusBadge,
  formatBytes,
  showPlatformError,
} from './platform-ui';
import { SubscriptionTab } from './tenant-subscription';
import { OneTimeLink } from './tenants-page';

const tenantKey = (id: string) => ['platform', 'tenant', id] as const;

/** Applies a workspace change answered with the new detail, without a second (audited) read. */
function useTenantMutation<TBody>(tenantId: string, method: 'POST' | 'PUT') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: TBody }) =>
      platformApi<PlatformTenantDetail>(`/tenants/${tenantId}${path}`, { method, body }),
    onSuccess: (detail) => {
      qc.setQueryData(tenantKey(tenantId), detail);
      void qc.invalidateQueries({ queryKey: ['platform', 'tenants'] });
      void qc.invalidateQueries({ queryKey: [...tenantKey(tenantId), 'audit'] });
    },
  });
}

// ─── Overview ────────────────────────────────────────────────────────────────

function OverviewTab({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Section title={t('platform.tenant.profile')}>
        <dl>
          <DetailRow label={t('platform.onboard.slug')}>
            <span className="font-mono">{tenant.slug}</span>
          </DetailRow>
          {tenant.legalName && (
            <DetailRow label={t('platform.tenant.legalName')}>{tenant.legalName}</DetailRow>
          )}
          <DetailRow label={t('platform.tenant.contact')}>
            {[tenant.email, tenant.phone].filter(Boolean).join(' · ') || '—'}
          </DetailRow>
          <DetailRow label={t('platform.tenant.location')}>
            {[tenant.city, tenant.country].filter(Boolean).join(', ')}
          </DetailRow>
          <DetailRow label={t('platform.onboard.owner')}>
            {tenant.owner ? `${tenant.owner.name} <${tenant.owner.email}>` : '—'}
          </DetailRow>
          <DetailRow label={t('platform.tenants.created')}>
            {f.dateTime(tenant.createdAt)}
          </DetailRow>
          <DetailRow label={t('platform.tenants.lastActivity')}>
            {tenant.lastActivityAt ? f.relative(tenant.lastActivityAt) : t('platform.never')}
          </DetailRow>
        </dl>
      </Section>
      <Section title={t('platform.tenant.statusTitle')}>
        <dl>
          <DetailRow label={t('platform.tenants.status')}>
            <TenantStatusBadge status={tenant.status} />
          </DetailRow>
          {tenant.statusReason && (
            <DetailRow label={t('platform.reason.label')}>{tenant.statusReason}</DetailRow>
          )}
          {tenant.statusChangedAt && (
            <DetailRow label={t('platform.tenant.statusChangedAt')}>
              {f.dateTime(tenant.statusChangedAt)}
            </DetailRow>
          )}
          <DetailRow label={t('platform.tenant.subscription')}>
            {tenant.subscription ? (
              <span className="flex flex-wrap items-center gap-1.5">
                {tenant.subscription.plan.name}
                <SubscriptionStatusBadge status={tenant.subscription.status} />
                <AccessBadge access={tenant.subscription.access} />
              </span>
            ) : (
              t('platform.subscription.none')
            )}
          </DetailRow>
        </dl>
      </Section>
      <Section title={t('platform.tenant.recentActivity')} className="lg:col-span-2">
        {tenant.recentAudit.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('platform.audit.empty')}</p>
        ) : (
          <ul className="grid gap-1.5 text-sm">
            {tenant.recentAudit.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-muted-foreground w-36 shrink-0 text-xs">
                  {f.dateTime(a.createdAt)}
                </span>
                <span title={a.action}>{auditActionLabel(t, a.action)}</span>
                <span className="text-muted-foreground text-xs">
                  {a.actor?.name ?? t(`platform.audit.actorType.${a.actorType}`)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ─── Limits & features ───────────────────────────────────────────────────────

const limitInput = z
  .string()
  .trim()
  .regex(/^\d{0,6}$/, 'Enter a whole number, or leave it empty to use the plan');
const limitsFormSchema = z.object({
  maxUsersOverride: limitInput,
  maxBranchesOverride: limitInput,
  reason: operatorReasonSchema,
});
type LimitsForm = z.infer<typeof limitsFormSchema>;

function LimitsSection({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = usePlatformAuth();
  const save = useTenantMutation<{
    maxUsersOverride: number | null;
    maxBranchesOverride: number | null;
    reason: string;
  }>(tenant.id, 'PUT');
  const defaults = React.useCallback(
    (): LimitsForm => ({
      maxUsersOverride: tenant.limits.maxUsersOverride?.toString() ?? '',
      maxBranchesOverride: tenant.limits.maxBranchesOverride?.toString() ?? '',
      reason: '',
    }),
    [tenant.limits],
  );
  const form = useForm<LimitsForm>({
    resolver: zodResolver(limitsFormSchema),
    defaultValues: defaults(),
  });
  React.useEffect(() => form.reset(defaults()), [defaults, form]);
  const { errors } = form.formState;
  const toNumber = (v: string) => (v === '' ? null : Number(v));
  return (
    <Section title={t('platform.limits.title')} description={t('platform.limits.description')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat
          label={t('platform.usage.users')}
          value={`${f.number(tenant.usage.users)} / ${f.number(tenant.limits.effective.maxUsers)}`}
          hint={t('platform.limits.planValue', {
            value: tenant.limits.plan ? f.number(tenant.limits.plan.maxUsers) : '—',
          })}
        />
        <Stat
          label={t('platform.usage.branches')}
          value={`${f.number(tenant.usage.branches)} / ${f.number(tenant.limits.effective.maxBranches)}`}
          hint={t('platform.limits.planValue', {
            value: tenant.limits.plan ? f.number(tenant.limits.plan.maxBranches) : '—',
          })}
        />
      </div>
      {can('tenants.manage') && (
        <form
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) =>
            save.mutate(
              {
                path: '/limits',
                body: {
                  maxUsersOverride: toNumber(v.maxUsersOverride),
                  maxBranchesOverride: toNumber(v.maxBranchesOverride),
                  reason: v.reason,
                },
              },
              {
                onSuccess: () => toast.success(t('platform.limits.saved')),
                onError: (err) => showPlatformError(err, form),
              },
            ),
          )}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('platform.limits.maxUsers')}
              htmlFor="lim-users"
              error={errors.maxUsersOverride?.message}
              hint={t('platform.limits.emptyUsesPlan')}
            >
              <Input inputMode="numeric" {...form.register('maxUsersOverride')} />
            </Field>
            <Field
              label={t('platform.limits.maxBranches')}
              htmlFor="lim-branches"
              error={errors.maxBranchesOverride?.message}
              hint={t('platform.limits.emptyUsesPlan')}
            >
              <Input inputMode="numeric" {...form.register('maxBranchesOverride')} />
            </Field>
          </div>
          <Field
            label={t('platform.reason.label')}
            htmlFor="lim-reason"
            error={errors.reason?.message}
            hint={t('platform.reason.hint')}
            required
          >
            <Textarea rows={2} maxLength={255} {...form.register('reason')} />
          </Field>
          <div>
            <Button type="submit" loading={save.isPending}>
              {t('platform.limits.save')}
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

type OverrideChoice = 'plan' | 'on' | 'off';

function FeaturesSection({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = usePlatformAuth();
  const manage = can('tenants.manage');
  const save = useTenantMutation<{ enabled: boolean | null; reason: string }>(tenant.id, 'PUT');
  const [pending, setPending] = React.useState<{
    feature: TenantFeature;
    choice: OverrideChoice;
  } | null>(null);
  const overrides = new Map(tenant.featureOverrides.map((o) => [o.feature, o]));
  return (
    <Section title={t('platform.features.title')} description={t('platform.features.description')}>
      <ul className="divide-y">
        {TENANT_FEATURES.map((feature) => {
          const o = overrides.get(feature);
          const choice: OverrideChoice = o ? (o.enabled ? 'on' : 'off') : 'plan';
          return (
            <li key={feature} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {t(`billing.features.${feature}.name`)}
                  <Badge variant={tenant.features[feature] ? 'success' : 'secondary'}>
                    {tenant.features[feature]
                      ? t('platform.features.on')
                      : t('platform.features.off')}
                  </Badge>
                </div>
                <div className="text-muted-foreground text-xs">
                  {t('platform.features.planSays', {
                    value: tenant.planFeatures[feature]
                      ? t('platform.features.on')
                      : t('platform.features.off'),
                  })}
                  {o &&
                    ` · ${t('platform.features.overriddenBy', {
                      name: o.setBy?.name ?? t('platform.unknown'),
                      time: f.dateTime(o.updatedAt),
                    })}${o.reason ? ` — ${o.reason}` : ''}`}
                </div>
              </div>
              <Select
                value={choice}
                disabled={!manage}
                onValueChange={(v) => {
                  if (v !== choice) setPending({ feature, choice: v as OverrideChoice });
                }}
              >
                <SelectTrigger className="w-44" aria-label={t(`billing.features.${feature}.name`)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="plan">{t('platform.features.followPlan')}</SelectItem>
                  <SelectItem value="on">{t('platform.features.forceOn')}</SelectItem>
                  <SelectItem value="off">{t('platform.features.forceOff')}</SelectItem>
                </SelectContent>
              </Select>
            </li>
          );
        })}
      </ul>
      <ReasonDialog
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        title={t('platform.features.confirmTitle')}
        description={
          pending
            ? t(`platform.features.confirm.${pending.choice}`, {
                feature: t(`billing.features.${pending.feature}.name`),
              })
            : undefined
        }
        confirmLabel={t('platform.features.apply')}
        onSubmit={async (reason) => {
          if (!pending) return;
          await save.mutateAsync({
            path: `/features/${pending.feature}`,
            body: { enabled: pending.choice === 'plan' ? null : pending.choice === 'on', reason },
          });
          toast.success(t('platform.features.saved'));
        }}
      />
    </Section>
  );
}

// ─── Usage ───────────────────────────────────────────────────────────────────

function UsageTab({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t, i18n } = useTranslation();
  const f = useFormatters();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label={t('platform.usage.users')} value={f.number(tenant.usage.users)} />
      <Stat label={t('platform.usage.branches')} value={f.number(tenant.usage.branches)} />
      <Stat label={t('platform.usage.customers')} value={f.number(tenant.usage.customers)} />
      <Stat label={t('platform.usage.orders30')} value={f.number(tenant.usage.ordersLast30Days)} />
      <Stat
        label={t('platform.usage.storage')}
        value={formatBytes(tenant.usage.storageBytes, i18n.language)}
      />
    </div>
  );
}

// ─── Audit ───────────────────────────────────────────────────────────────────

export function AuditChanges({ changes }: { changes: unknown }) {
  const { t } = useTranslation();
  if (changes === null || changes === undefined) return null;
  // The written reason of a privileged change is what a reviewer reads first: show it in the row.
  const reason =
    typeof changes === 'object' && typeof (changes as { reason?: unknown }).reason === 'string'
      ? (changes as { reason: string }).reason
      : null;
  return (
    <div className="grid gap-1 text-xs">
      {reason && (
        <p className="max-w-xs">
          <span className="text-muted-foreground">{t('platform.reason.label')}: </span>
          {reason}
        </p>
      )}
      <details>
        <summary className="text-muted-foreground cursor-pointer">
          {t('platform.audit.details')}
        </summary>
        <pre className="bg-muted mt-1 max-h-60 max-w-md overflow-auto rounded p-2 text-[11px]">
          {JSON.stringify(changes, null, 2)}
        </pre>
      </details>
    </div>
  );
}

export function useAuditColumns(withTenant: boolean) {
  const { t } = useTranslation();
  const f = useFormatters();
  return React.useMemo<ColumnDef<PlatformAuditEntryDto, unknown>[]>(
    () => [
      {
        id: 'time',
        header: t('platform.audit.time'),
        cell: ({ row }) => <span className="text-xs">{f.dateTime(row.original.createdAt)}</span>,
      },
      {
        id: 'actor',
        header: t('platform.audit.actor'),
        cell: ({ row: { original: a } }) => (
          <div className="min-w-0">
            <div className="truncate">{a.actor?.name ?? '—'}</div>
            <Badge variant={a.actorType === 'PLATFORM_USER' ? 'warning' : 'outline'}>
              {t(`platform.audit.actorType.${a.actorType}`)}
            </Badge>
          </div>
        ),
      },
      ...(withTenant
        ? [
            {
              id: 'tenant',
              header: t('platform.tenants.workspace'),
              cell: ({ row }: { row: { original: PlatformAuditEntryDto } }) =>
                row.original.tenant ? (
                  <Link
                    to={`/platform/tenants/${row.original.tenant.id}`}
                    className="hover:underline"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {row.original.tenant.name}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">{t('platform.audit.platformWide')}</span>
                ),
            } satisfies ColumnDef<PlatformAuditEntryDto, unknown>,
          ]
        : []),
      {
        id: 'action',
        header: t('platform.audit.action'),
        cell: ({ row: { original: a } }) => (
          <div className="grid gap-0.5">
            <span className="font-medium">{auditActionLabel(t, a.action)}</span>
            <code className="text-muted-foreground text-xs">{a.action}</code>
            {a.entityType && (
              <span className="text-muted-foreground text-xs">
                {t(`audit.entities.${a.entityType}`, { defaultValue: a.entityType })}
                {a.entityId ? ` · ${a.entityId.slice(0, 12)}` : ''}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'changes',
        header: t('platform.audit.changes'),
        cell: ({ row }) => <AuditChanges changes={row.original.changes} />,
      },
      {
        id: 'ip',
        header: t('platform.audit.ip'),
        cell: ({ row }) => (
          <span className="text-muted-foreground font-mono text-xs">{row.original.ip ?? '—'}</span>
        ),
      },
    ],
    [t, f, withTenant],
  );
}

function AuditTab({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation();
  const [action, setAction] = React.useState('');
  const debounced = useDebounce(action.trim(), 400);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [debounced]);
  const query = useQuery({
    queryKey: [...tenantKey(tenantId), 'audit', { debounced, page }],
    queryFn: ({ signal }) =>
      platformApi<Paginated<PlatformAuditEntryDto>>(`/tenants/${tenantId}/audit`, {
        signal,
        query: { action: debounced || undefined, page, pageSize: 25 },
      }),
    placeholderData: keepPreviousData,
  });
  const columns = useAuditColumns(false);
  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-xs">{t('platform.audit.tenantNotice')}</p>
      <div className="relative sm:w-72">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
        <Input
          type="search"
          className="pl-8"
          placeholder={t('platform.audit.actionFilter')}
          aria-label={t('platform.audit.actionFilter')}
          value={action}
          onChange={(e) => setAction(e.target.value)}
        />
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
          empty={<EmptyState title={t('platform.audit.empty')} />}
        />
      )}
    </div>
  );
}

// ─── Support ─────────────────────────────────────────────────────────────────

function SupportTab({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const [page, setPage] = React.useState(1);
  const query = useQuery({
    queryKey: ['platform', 'support', 'list', { tenantId, page }],
    queryFn: ({ signal }) =>
      platformApi<Paginated<PlatformSupportTicketDto>>('/support', {
        signal,
        query: { tenantId, page, pageSize: 25 },
      }),
    placeholderData: keepPreviousData,
  });
  const columns = React.useMemo<ColumnDef<PlatformSupportTicketDto, unknown>[]>(
    () => [
      {
        id: 'subject',
        header: t('support.fields.subject'),
        cell: ({ row: { original: s } }) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{s.subject}</div>
            <div className="text-muted-foreground tabular text-xs">
              {s.ticketNumber} · {t(`support.category.${s.category}`)}
            </div>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('support.fields.status'),
        cell: ({ row }) => (
          <span className="flex flex-wrap gap-1">
            <TicketStatusBadge status={row.original.status} />
            <TicketPriorityBadge priority={row.original.priority} />
          </span>
        ),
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
  return query.isError ? (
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
      onRowClick={(r) => void navigate(`/platform/support/${r.id}`)}
      empty={<EmptyState icon={LifeBuoyIcon} title={t('support.empty')} />}
    />
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

type StatusAction = 'suspend' | 'reactivate' | 'cancel';

function OwnerLinkDialog({
  tenantId,
  open,
  onClose,
}: {
  tenantId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [result, setResult] = React.useState<Omit<PlatformOnboardResponse, 'tenant'> | null>(null);
  React.useEffect(() => {
    if (open) setResult(null);
  }, [open]);
  const issue = useMutation({
    mutationFn: () =>
      platformApi<Omit<PlatformOnboardResponse, 'tenant'>>(`/tenants/${tenantId}/owner-link`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setResult(res);
      void qc.invalidateQueries({ queryKey: [...tenantKey(tenantId), 'audit'] });
    },
    onError: (err) => showPlatformError(err),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !issue.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('platform.ownerLink.title')}</DialogTitle>
          <DialogDescription>{t('platform.ownerLink.description')}</DialogDescription>
        </DialogHeader>
        {result && (
          <div className="grid gap-3 text-sm">
            <p>
              {result.emailed
                ? t('platform.onboard.emailed', { email: result.owner.email })
                : t('platform.onboard.notEmailed', { email: result.owner.email })}
            </p>
            {result.passwordSetUrl && (
              <OneTimeLink url={result.passwordSetUrl} expiresAt={result.passwordSetExpiresAt} />
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={issue.isPending}>
            {t('platform.close')}
          </Button>
          {!result && (
            <Button loading={issue.isPending} onClick={() => issue.mutate()}>
              {t('platform.ownerLink.issue')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TenantDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { can } = usePlatformAuth();
  const [tab, setTab] = React.useState('overview');
  const [statusAction, setStatusAction] = React.useState<StatusAction | null>(null);
  const [ownerLink, setOwnerLink] = React.useState(false);
  const changeStatus = useTenantMutation<{ reason: string }>(id, 'POST');
  const query = useQuery({
    queryKey: tenantKey(id),
    queryFn: ({ signal }) => platformApi<PlatformTenantDetail>(`/tenants/${id}`, { signal }),
  });

  if (query.isPending) return <PageSkeleton />;
  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return notFound ? (
      <EmptyState
        title={t('platform.tenant.notFound')}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/platform/tenants">{t('platform.tenant.back')}</Link>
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
  }
  const tenant = query.data;
  const manage = can('tenants.manage');

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/platform/tenants">
          <ArrowLeftIcon /> {t('platform.tenant.back')}
        </Link>
      </Button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {tenant.name}
            <TenantStatusBadge status={tenant.status} />
          </span>
        }
        description={t('platform.auditedNotice')}
        actions={
          manage && (
            <>
              <Button variant="outline" size="sm" onClick={() => setOwnerLink(true)}>
                <KeyRoundIcon /> {t('platform.ownerLink.action')}
              </Button>
              {tenant.status === 'SUSPENDED' || tenant.status === 'CANCELLED' ? (
                <Button size="sm" variant="outline" onClick={() => setStatusAction('reactivate')}>
                  <PlayCircleIcon /> {t('platform.tenant.reactivate')}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setStatusAction('suspend')}>
                  <PauseCircleIcon /> {t('platform.tenant.suspend')}
                </Button>
              )}
              {/* Cancelling also ends the subscription, so it needs subscriptions.manage too. */}
              {tenant.status !== 'CANCELLED' && can('subscriptions.manage') && (
                <Button size="sm" variant="destructive" onClick={() => setStatusAction('cancel')}>
                  <BanIcon /> {t('platform.tenant.cancel')}
                </Button>
              )}
            </>
          )
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4 flex-wrap">
          <TabsTrigger value="overview">{t('platform.tenant.tabs.overview')}</TabsTrigger>
          <TabsTrigger value="subscription">{t('platform.tenant.tabs.subscription')}</TabsTrigger>
          <TabsTrigger value="limits">{t('platform.tenant.tabs.limits')}</TabsTrigger>
          <TabsTrigger value="usage">{t('platform.tenant.tabs.usage')}</TabsTrigger>
          {can('audit.view') && (
            <TabsTrigger value="audit">{t('platform.tenant.tabs.audit')}</TabsTrigger>
          )}
          {can('support.view') && (
            <TabsTrigger value="support">{t('platform.tenant.tabs.support')}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="overview">
          <OverviewTab tenant={tenant} />
        </TabsContent>
        <TabsContent value="subscription">
          <SubscriptionTab tenant={tenant} />
        </TabsContent>
        <TabsContent value="limits">
          <div className="grid gap-4">
            <LimitsSection tenant={tenant} />
            <FeaturesSection tenant={tenant} />
          </div>
        </TabsContent>
        <TabsContent value="usage">
          <UsageTab tenant={tenant} />
        </TabsContent>
        {/* Rendered only while open: reading a workspace's audit log is itself audited. */}
        {tab === 'audit' && can('audit.view') && (
          <TabsContent value="audit">
            <AuditTab tenantId={tenant.id} />
          </TabsContent>
        )}
        {tab === 'support' && can('support.view') && (
          <TabsContent value="support">
            <SupportTab tenantId={tenant.id} />
          </TabsContent>
        )}
      </Tabs>
      <ReasonDialog
        open={Boolean(statusAction)}
        onClose={() => setStatusAction(null)}
        title={statusAction ? t(`platform.tenant.${statusAction}Title`, { name: tenant.name }) : ''}
        description={statusAction ? t(`platform.tenant.${statusAction}Description`) : undefined}
        confirmLabel={statusAction ? t(`platform.tenant.${statusAction}`) : ''}
        destructive={statusAction !== 'reactivate'}
        onSubmit={async (reason) => {
          if (!statusAction) return;
          await changeStatus.mutateAsync({ path: `/${statusAction}`, body: { reason } });
          toast.success(t(`platform.tenant.${statusAction}Done`));
        }}
      />
      <OwnerLinkDialog tenantId={tenant.id} open={ownerLink} onClose={() => setOwnerLink(false)} />
    </>
  );
}
