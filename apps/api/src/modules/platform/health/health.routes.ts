/**
 * System health for operators: database round trip, migrations, scheduled jobs (from JobRun),
 * this API process, which integrations the server is configured for (read-only) and outbound
 * message delivery in the last 24 hours. Nothing here contains a secret.
 */
import type { PlatformHealth } from '@linenflow/shared';
import { performance } from 'node:perf_hooks';
import { env } from '../../../config/env.js';
import { INSTANCE } from '../../../lib/jobs.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { prisma } from '../../../lib/prisma.js';
import { notificationChannels } from '../../notifications/notification.service.js';
import { iso, sqlTimestamp } from '../common.js';

/** A run still RUNNING after this long has almost certainly lost its process. */
const STALE_MS = 3600_000;
const DAY_MS = 86_400_000;

async function database() {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, roundTripMs: Math.round((performance.now() - start) * 10) / 10, error: null };
  } catch {
    return { ok: false, roundTripMs: null, error: 'The database did not answer' };
  }
}

async function migrations(): Promise<PlatformHealth['migrations']> {
  const [latest, failed, applied] = await Promise.all([
    prisma.$queryRaw<{ migration_name: string; finished_at: Date | null }[]>`
      SELECT migration_name, finished_at FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY finished_at DESC, migration_name DESC LIMIT 1`,
    prisma.$queryRaw<{ migration_name: string; started_at: Date }[]>`
      SELECT migration_name, started_at FROM "_prisma_migrations"
      WHERE finished_at IS NULL AND rolled_back_at IS NULL ORDER BY started_at`,
    prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  ]);
  return {
    latest: latest[0]
      ? { name: latest[0].migration_name, finishedAt: iso(latest[0].finished_at) }
      : null,
    applied: applied[0]?.count ?? 0,
    failed: failed.map((f) => ({ name: f.migration_name, startedAt: f.started_at.toISOString() })),
  };
}

async function jobs(now: Date) {
  const since = new Date(now.getTime() - DAY_MS);
  const [last, failed] = await Promise.all([
    prisma.$queryRaw<
      {
        job: string;
        status: string;
        startedAt: Date;
        finishedAt: Date | null;
        error: string | null;
        instance: string | null;
      }[]
    >`
      SELECT DISTINCT ON (job) job, status, "startedAt", "finishedAt", error, instance
      FROM "JobRun" ORDER BY job, "startedAt" DESC, id DESC`,
    prisma.$queryRaw<{ job: string; count: number }[]>`
      SELECT job, COUNT(*)::int AS count FROM "JobRun"
      WHERE status = 'FAILED' AND "startedAt" >= ${sqlTimestamp(since)} GROUP BY job`,
  ]);
  const failedByJob = new Map(failed.map((f) => [f.job, f.count]));
  return {
    jobs: last.map((r) => ({
      name: r.job,
      lastRun: {
        status: r.status,
        startedAt: r.startedAt.toISOString(),
        finishedAt: iso(r.finishedAt),
        durationMs: r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null,
        error: r.error,
        instance: r.instance,
        stale: r.status === 'RUNNING' && now.getTime() - r.startedAt.getTime() > STALE_MS,
      },
      failedLast24h: failedByJob.get(r.job) ?? 0,
    })),
    failedJobsLast24h: failed.reduce((a, f) => a + f.count, 0),
  };
}

export async function platformHealth(now = new Date()): Promise<PlatformHealth> {
  const db = await database();
  const channels = notificationChannels();
  const on = (name: string) => channels.find((c) => c.name === name)?.enabled ?? false;
  const [mig, job, outbound] = db.ok
    ? await Promise.all([
        migrations(),
        jobs(now),
        prisma.outboundMessage.groupBy({
          by: ['channel', 'status'],
          where: { createdAt: { gte: new Date(now.getTime() - DAY_MS) } },
          _count: { _all: true },
          orderBy: [{ channel: 'asc' }, { status: 'asc' }],
        }),
      ])
    : [
        { latest: null, applied: 0, failed: [] },
        { jobs: [], failedJobsLast24h: 0 },
        [],
      ];
  const mem = process.memoryUsage();
  return {
    checkedAt: now.toISOString(),
    database: db,
    migrations: mig,
    jobs: job.jobs,
    failedJobsLast24h: job.failedJobsLast24h,
    process: {
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      instance: INSTANCE,
      memory: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, heapTotalBytes: mem.heapTotal },
      environment: env.NODE_ENV,
    },
    integrations: { email: on('email'), sms: on('sms'), whatsapp: on('whatsapp') },
    outboundMessagesLast24h: outbound.map((o) => ({
      channel: o.channel,
      status: o.status,
      count: o._count._all,
    })),
  };
}

export const platformHealthRouter = new PlatformRouter('/health', 'System health').route({
  method: 'get',
  path: '/',
  summary: 'Database, migrations, scheduled jobs, this process and integrations',
  permission: 'health.view',
  handler: () => platformHealth(),
});
