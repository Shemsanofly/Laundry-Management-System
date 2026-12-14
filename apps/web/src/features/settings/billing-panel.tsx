import {
  TENANT_FEATURES,
  type BillingOverviewDto,
  type BillingPaymentDto,
  type BillingPlanDto,
  type SubscriptionStatus,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type * as React from 'react';
import { CheckIcon, LifeBuoyIcon, LockIcon, ReceiptIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { BILLING_SUPPORT_PATH } from '@/features/auth/subscription';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { accessExplanation } from './billing-status';
import { UsageMeter } from './plan-usage';

const billingKey = ['tenant', 'billing'] as const;

const STATUS_VARIANT: Record<SubscriptionStatus, 'info' | 'success' | 'warning' | 'destructive'> = {
  TRIALING: 'info',
  ACTIVE: 'success',
  PAST_DUE: 'warning',
  CANCELLED: 'destructive',
  EXPIRED: 'destructive',
};

/**
 * Plan & billing tab of Settings: the subscription in plain language, usage against limits,
 * features, payment history and the plans on offer. Plan changes and payments are handled by
 * LinenFlow staff, so the only action is to contact them.
 */
export function BillingPanel() {
  const { t } = useTranslation();
  const billing = useQuery({
    queryKey: billingKey,
    queryFn: () => api<BillingOverviewDto>('/tenant/billing'),
  });

  if (billing.isPending)
    return (
      <div className="grid gap-5" role="status" aria-label={t('common.loading')}>
        <Skeleton className="h-44 rounded-xl" />
        <Skeleton className="h-36 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  if (billing.isError)
    return (
      <ErrorState
        error={billing.error}
        onRetry={() => void billing.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  const b = billing.data;

  return (
    <div className="grid gap-5">
      <SubscriptionCard billing={b} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('billing.usage.title')}</CardTitle>
            <CardDescription>{t('billing.usage.description')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <UsageMeter
              label={t('billing.usage.users')}
              used={b.usage.users}
              max={b.limits.maxUsers}
            />
            <UsageMeter
              label={t('billing.usage.branches')}
              used={b.usage.branches}
              max={b.limits.maxBranches}
            />
            {(b.usage.users >= b.limits.maxUsers || b.usage.branches >= b.limits.maxBranches) && (
              <p className="text-muted-foreground text-xs">{t('billing.usage.atLimit')}</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('billing.included.title')}</CardTitle>
            <CardDescription>{t('billing.included.description')}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2.5 text-sm">
              {TENANT_FEATURES.map((f) => {
                const on = b.features[f];
                return (
                  <li key={f} className="flex items-start gap-2">
                    {on ? (
                      <CheckIcon className="text-success mt-0.5 size-4 shrink-0" aria-hidden />
                    ) : (
                      <XIcon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                    )}
                    <div className={cn(!on && 'text-muted-foreground')}>
                      <span className="font-medium">{t(`billing.features.${f}.name`)}</span>
                      <span className="sr-only">
                        {' '}
                        ({on ? t('billing.included.included') : t('billing.included.notIncluded')})
                      </span>
                      <p className="text-muted-foreground text-xs">
                        {t(`billing.features.${f}.description`)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      </div>
      <PaymentHistory payments={b.payments} />
      <PlanComparison plans={b.plans} />
    </div>
  );
}

function SubscriptionCard({ billing: b }: { billing: BillingOverviewDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const sub = b.subscription;
  const explanation = accessExplanation(b);
  const dates = Object.fromEntries(
    Object.entries(explanation.dates).map(([k, v]) => [k, f.date(v)]),
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>{sub ? sub.planName : t('billing.noSubscription')}</CardTitle>
            {sub && (
              <CardDescription>
                {t('billing.perMonth', { price: f.money(sub.monthlyPrice, sub.currency) })}
              </CardDescription>
            )}
          </div>
          {sub && (
            <Badge variant={STATUS_VARIANT[sub.status]}>{t(`billing.status.${sub.status}`)}</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div
          className={cn(
            'rounded-lg border px-3 py-2.5 text-sm',
            b.access === 'inactive'
              ? 'border-destructive/30 bg-destructive/8'
              : b.access === 'grace'
                ? 'border-warning/50 bg-warning/10'
                : 'bg-muted/40',
          )}
        >
          <p className="flex items-start gap-2 font-medium">
            {b.access === 'inactive' && (
              <LockIcon className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            {t(explanation.key, dates)}
          </p>
          {b.access === 'inactive' && (
            <p className="text-muted-foreground mt-1">{t('billing.readOnly.explain')}</p>
          )}
        </div>

        {sub && (
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            {sub.trialEndsAt && sub.status === 'TRIALING' && (
              <Fact label={t('billing.facts.trialEnds')}>{f.date(sub.trialEndsAt)}</Fact>
            )}
            {sub.currentPeriodStart && sub.currentPeriodEnd && (
              <Fact label={t('billing.facts.currentPeriod')}>
                {t('billing.periodRange', {
                  from: f.date(sub.currentPeriodStart),
                  to: f.date(sub.currentPeriodEnd),
                })}
              </Fact>
            )}
            {sub.graceEndsAt && (b.access === 'active' || b.access === 'grace') && (
              <Fact label={t('billing.facts.readOnlyFrom')}>{f.date(sub.graceEndsAt)}</Fact>
            )}
          </dl>
        )}

        <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground max-w-xl text-xs">{t('billing.contactHint')}</p>
          <Button asChild variant={b.access === 'inactive' ? 'default' : 'outline'}>
            <Link to={BILLING_SUPPORT_PATH}>
              <LifeBuoyIcon /> {t('billing.contact')}
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function PaymentHistory({ payments }: { payments: BillingPaymentDto[] }) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('billing.payments.title')}</CardTitle>
        <CardDescription>{t('billing.payments.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {payments.length === 0 ? (
          <EmptyState
            icon={ReceiptIcon}
            title={t('billing.payments.empty')}
            description={t('billing.payments.emptyDescription')}
            className="py-8"
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('billing.payments.paidAt')}</TableHead>
                  <TableHead className="text-right">{t('billing.payments.amount')}</TableHead>
                  <TableHead>{t('billing.payments.method')}</TableHead>
                  <TableHead>{t('billing.payments.reference')}</TableHead>
                  <TableHead>{t('billing.payments.period')}</TableHead>
                  <TableHead>{t('billing.payments.plan')}</TableHead>
                  <TableHead>{t('billing.payments.status')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id} className={cn(p.voided && 'text-muted-foreground')}>
                    <TableCell className="whitespace-nowrap">{f.date(p.paidAt)}</TableCell>
                    <TableCell
                      className={cn(
                        'tabular whitespace-nowrap text-right',
                        p.voided && 'line-through',
                      )}
                    >
                      {f.money(p.amount, p.currency)}
                    </TableCell>
                    <TableCell>{t(`billing.method.${p.method}`)}</TableCell>
                    <TableCell className="font-mono text-xs">{p.reference ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {t('billing.periodRange', {
                        from: f.date(p.periodStart),
                        to: f.date(p.periodEnd),
                      })}
                    </TableCell>
                    <TableCell>{p.planName}</TableCell>
                    <TableCell>
                      {p.voided ? (
                        <div className="grid gap-0.5">
                          <Badge variant="destructive">{t('billing.payments.voided')}</Badge>
                          {p.voidReason && <span className="text-xs">{p.voidReason}</span>}
                        </div>
                      ) : (
                        <Badge variant="success">{t('billing.payments.paid')}</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PlanComparison({ plans }: { plans: BillingPlanDto[] }) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('billing.plans.title')}</CardTitle>
        <CardDescription>{t('billing.plans.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {plans.length === 0 ? (
          <EmptyState title={t('billing.plans.empty')} className="py-8" />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {plans.map((p) => (
              <li
                key={p.code}
                className={cn(
                  'flex flex-col gap-3 rounded-lg border p-4',
                  p.current && 'border-primary ring-primary/20 ring-2',
                )}
                aria-current={p.current || undefined}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{p.name}</p>
                    <p className="text-muted-foreground text-sm">
                      {t('billing.perMonth', { price: f.money(p.monthlyPrice, p.currency) })}
                    </p>
                  </div>
                  {p.current && <Badge>{t('billing.plans.current')}</Badge>}
                </div>
                {p.description && <p className="text-muted-foreground text-sm">{p.description}</p>}
                <ul className="grid gap-1.5 text-sm">
                  <li>{t('billing.plans.users', { count: p.maxUsers })}</li>
                  <li>{t('billing.plans.branches', { count: p.maxBranches })}</li>
                  {TENANT_FEATURES.map((feature) => (
                    <li
                      key={feature}
                      className={cn(
                        'flex items-center gap-2',
                        !p.features[feature] && 'text-muted-foreground',
                      )}
                    >
                      {p.features[feature] ? (
                        <CheckIcon className="text-success size-4 shrink-0" aria-hidden />
                      ) : (
                        <XIcon className="size-4 shrink-0" aria-hidden />
                      )}
                      {t(`billing.features.${feature}.name`)}
                      <span className="sr-only">
                        (
                        {p.features[feature]
                          ? t('billing.included.included')
                          : t('billing.included.notIncluded')}
                        )
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
