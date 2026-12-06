import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import * as React from 'react';
import { ArrowRightIcon, CheckCircle2Icon, CircleIcon, LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { OverviewDto } from '@/lib/types';
import { cn } from '@/lib/utils';
import { auditActionLabel } from '@/features/audit/audit-labels';

// Charts (recharts) load with the dashboard, not with the sign-in screen.
const OperationsDashboard = React.lazy(() =>
  import('./dashboard').then((m) => ({ default: m.OperationsDashboard })),
);

function greetingKey(timezone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone,
    }).format(new Date()),
  );
  return hour < 12
    ? 'home.greeting.morning'
    : hour < 17
      ? 'home.greeting.afternoon'
      : 'home.greeting.evening';
}

export function HomePage() {
  const { t } = useTranslation();
  const { user, tenant } = useSession();
  const { can } = useAuth();
  const f = useFormatters();
  const overview = useQuery({
    queryKey: ['tenant', 'overview'],
    queryFn: () => api<OverviewDto>('/tenant/overview'),
    enabled: can('dashboard.view'),
  });
  const firstName = user.name.split(' ')[0];
  const trialDaysLeft = tenant.subscription?.trialEndsAt
    ? Math.max(
        0,
        Math.ceil((new Date(tenant.subscription.trialEndsAt).getTime() - Date.now()) / 86_400_000),
      )
    : null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
      <PageHeader
        title={t(greetingKey(tenant.settings.timezone), { name: firstName })}
        description={t('home.subtitle', { workspace: tenant.name })}
        actions={
          tenant.subscription?.status === 'TRIALING' && trialDaysLeft !== null ? (
            <Badge variant="info">{t('home.trial', { count: trialDaysLeft })}</Badge>
          ) : undefined
        }
      />

      <div className="grid gap-6">
        <React.Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
          <OperationsDashboard
            fallback={
              <Card>
                <CardContent>
                  <p className="text-muted-foreground text-sm">{t('home.limitedAccess')}</p>
                </CardContent>
              </Card>
            }
          />
        </React.Suspense>

        {can('dashboard.view') &&
          (overview.isError ? (
            <Card>
              <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
            </Card>
          ) : (
            <div className="grid gap-6 lg:grid-cols-5">
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>{t('home.setup.title')}</CardTitle>
                  <CardDescription>{t('home.setup.description')}</CardDescription>
                </CardHeader>
                <CardContent>
                  {overview.data ? (
                    <ul className="space-y-1">
                      {[
                        {
                          done: overview.data.setup.profileComplete,
                          label: t('home.setup.profile'),
                          to: '/settings',
                          perm: can('settings.edit'),
                        },
                        {
                          done: overview.data.setup.logoUploaded,
                          label: t('home.setup.logo'),
                          to: '/settings',
                          perm: can('settings.edit'),
                        },
                        {
                          done: overview.data.setup.hasTeam,
                          label: t('home.setup.team'),
                          to: '/users',
                          perm: can('users.create'),
                        },
                        {
                          done: user.twoFactorEnabled,
                          label: t('home.setup.twoFactor'),
                          to: '/profile?tab=security',
                          perm: true,
                        },
                      ].map((s) => (
                        <li key={s.label}>
                          <Link
                            to={s.to}
                            aria-disabled={!s.perm}
                            className={cn(
                              'hover:bg-muted flex items-center gap-3 rounded-md px-2 py-2 text-sm transition',
                              !s.perm && 'pointer-events-none opacity-60',
                            )}
                          >
                            {s.done ? (
                              <CheckCircle2Icon className="text-success size-5" />
                            ) : (
                              <CircleIcon className="text-muted-foreground/50 size-5" />
                            )}
                            <span
                              className={cn(
                                'flex-1',
                                s.done && 'text-muted-foreground line-through',
                              )}
                            >
                              {s.label}
                            </span>
                            {!s.done && s.perm && (
                              <ArrowRightIcon className="text-muted-foreground size-4" />
                            )}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Skeleton className="h-36" />
                  )}
                </CardContent>
              </Card>

              <Card className="lg:col-span-3">
                <CardHeader className="flex-row items-center justify-between">
                  <div>
                    <CardTitle>{t('home.activity.title')}</CardTitle>
                    <CardDescription>{t('home.activity.description')}</CardDescription>
                  </div>
                  {can('audit_logs.view') && (
                    <Button asChild variant="ghost" size="sm">
                      <Link to="/audit-log">
                        {t('common.viewAll')} <ArrowRightIcon />
                      </Link>
                    </Button>
                  )}
                </CardHeader>
                <CardContent>
                  {!can('audit_logs.view') ? (
                    <p className="text-muted-foreground flex items-center gap-2 text-sm">
                      <LockIcon className="size-4" /> {t('home.activity.noAccess')}
                    </p>
                  ) : overview.data ? (
                    overview.data.recentActivity.length ? (
                      <ol className="relative space-y-4 border-l pl-5">
                        {overview.data.recentActivity.map((a) => (
                          <li key={a.id} className="relative">
                            <span
                              className="bg-primary ring-card absolute -left-[25px] top-1.5 size-2 rounded-full ring-4"
                              aria-hidden
                            />
                            <p className="text-sm">
                              <span className="font-medium">
                                {a.actor?.name ?? t(`audit.actor.${a.actorType}`)}
                              </span>{' '}
                              {auditActionLabel(t, a.action)}
                            </p>
                            <p className="text-muted-foreground text-xs">
                              {f.relative(a.createdAt)}
                            </p>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-muted-foreground text-sm">{t('home.activity.empty')}</p>
                    )
                  ) : (
                    <Skeleton className="h-40" />
                  )}
                </CardContent>
              </Card>
            </div>
          ))}
      </div>
    </motion.div>
  );
}
