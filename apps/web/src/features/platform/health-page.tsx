import type { PlatformHealth } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2Icon, RefreshCwIcon, XCircleIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import { DetailRow, PageSkeleton, Section, Stat, formatBytes } from './platform-ui';

function Ok({ ok, label }: { ok: boolean; label?: string }) {
  const { t } = useTranslation();
  return ok ? (
    <span className="text-success inline-flex items-center gap-1">
      <CheckCircle2Icon className="size-4" aria-hidden /> {label ?? t('platform.health.ok')}
    </span>
  ) : (
    <span className="text-destructive inline-flex items-center gap-1">
      <XCircleIcon className="size-4" aria-hidden /> {label ?? t('platform.health.failing')}
    </span>
  );
}

function duration(seconds: number) {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function HealthPage() {
  const { t, i18n } = useTranslation();
  const f = useFormatters();
  const query = useQuery({
    queryKey: ['platform', 'health'],
    queryFn: ({ signal }) => platformApi<PlatformHealth>('/health', { signal }),
    staleTime: 15_000,
  });
  const h = query.data;

  return (
    <>
      <PageHeader
        title={t('platform.health.title')}
        description={t('platform.health.description')}
        actions={
          <Button
            variant="outline"
            size="sm"
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCwIcon /> {t('platform.health.refresh')}
          </Button>
        }
      />
      {query.isPending ? (
        <PageSkeleton />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={t('platform.health.database')}
              value={<Ok ok={h!.database.ok} />}
              hint={
                h!.database.roundTripMs !== null
                  ? t('platform.health.roundTrip', { ms: h!.database.roundTripMs })
                  : (h!.database.error ?? undefined)
              }
            />
            <Stat
              label={t('platform.health.migrations')}
              value={<Ok ok={h!.migrations.failed.length === 0} />}
              hint={t('platform.health.migrationsApplied', { count: h!.migrations.applied })}
            />
            <Stat
              label={t('platform.health.failedJobs')}
              value={f.number(h!.failedJobsLast24h)}
              hint={t('platform.health.last24h')}
            />
            <Stat
              label={t('platform.health.uptime')}
              value={duration(h!.process.uptimeSeconds)}
              hint={`${h!.process.instance} · ${h!.process.environment}`}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t('platform.health.process')}>
              <dl>
                <DetailRow label={t('platform.health.node')}>{h!.process.nodeVersion}</DetailRow>
                <DetailRow label={t('platform.health.memory')}>
                  {t('platform.health.memoryValue', {
                    rss: formatBytes(h!.process.memory.rssBytes, i18n.language),
                    heap: formatBytes(h!.process.memory.heapUsedBytes, i18n.language),
                    total: formatBytes(h!.process.memory.heapTotalBytes, i18n.language),
                  })}
                </DetailRow>
                <DetailRow label={t('platform.health.latestMigration')}>
                  {h!.migrations.latest ? (
                    <>
                      <code className="text-xs">{h!.migrations.latest.name}</code>
                      {h!.migrations.latest.finishedAt && (
                        <div className="text-muted-foreground text-xs">
                          {f.dateTime(h!.migrations.latest.finishedAt)}
                        </div>
                      )}
                    </>
                  ) : (
                    '—'
                  )}
                </DetailRow>
                {h!.migrations.failed.map((m) => (
                  <DetailRow key={m.name} label={t('platform.health.failedMigration')}>
                    <code className="text-destructive text-xs">{m.name}</code>
                  </DetailRow>
                ))}
                <DetailRow label={t('platform.health.checkedAt')}>
                  {f.dateTime(h!.checkedAt)}
                </DetailRow>
              </dl>
            </Section>
            <Section
              title={t('platform.health.integrations')}
              description={t('platform.health.integrationsHint')}
            >
              <dl>
                {(['email', 'sms', 'whatsapp'] as const).map((k) => (
                  <DetailRow key={k} label={t(`platform.health.channel.${k}`)}>
                    <Ok
                      ok={h!.integrations[k]}
                      label={
                        h!.integrations[k]
                          ? t('platform.health.configured')
                          : t('platform.health.notConfigured')
                      }
                    />
                  </DetailRow>
                ))}
              </dl>
              <h3 className="mt-2 text-xs font-medium">{t('platform.health.outbound')}</h3>
              {h!.outboundMessagesLast24h.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('platform.health.noOutbound')}</p>
              ) : (
                <ul className="grid gap-1 text-sm">
                  {h!.outboundMessagesLast24h.map((o) => (
                    <li key={`${o.channel}-${o.status}`} className="flex justify-between gap-2">
                      <span>
                        {o.channel} · <code className="text-xs">{o.status}</code>
                      </span>
                      <span className="tabular">{f.number(o.count)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
          <Section title={t('platform.health.jobs')}>
            {h!.jobs.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('platform.health.noJobs')}</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('platform.health.job')}</TableHead>
                      <TableHead>{t('platform.health.lastRun')}</TableHead>
                      <TableHead>{t('platform.health.duration')}</TableHead>
                      <TableHead>{t('platform.health.failed24h')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {h!.jobs.map((j) => (
                      <TableRow key={j.name}>
                        <TableCell>
                          <code className="text-xs">{j.name}</code>
                        </TableCell>
                        <TableCell>
                          {j.lastRun ? (
                            <div className="grid gap-0.5">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <Badge
                                  variant={
                                    j.lastRun.stale
                                      ? 'warning'
                                      : j.lastRun.status === 'SUCCEEDED'
                                        ? 'success'
                                        : j.lastRun.status === 'FAILED'
                                          ? 'destructive'
                                          : 'info'
                                  }
                                >
                                  {j.lastRun.stale ? t('platform.health.stale') : j.lastRun.status}
                                </Badge>
                                <span className="text-xs">{f.relative(j.lastRun.startedAt)}</span>
                              </span>
                              {j.lastRun.error && (
                                <span
                                  className="text-destructive max-w-md truncate text-xs"
                                  title={j.lastRun.error}
                                >
                                  {j.lastRun.error}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-xs">
                              {t('platform.never')}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="tabular text-xs">
                          {j.lastRun?.durationMs != null
                            ? `${f.number(j.lastRun.durationMs)} ms`
                            : '—'}
                        </TableCell>
                        <TableCell className="tabular">{f.number(j.failedLast24h)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>
        </div>
      )}
    </>
  );
}
