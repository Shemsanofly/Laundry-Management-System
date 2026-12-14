import { hostname } from 'node:os';
import type { Prisma } from '@prisma/client';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

/** Identifies this API process in JobRun rows (several instances may run). */
export const INSTANCE = `${hostname()}:${process.pid}`.slice(0, 80);

export type JobResult = Record<string, number | string | boolean | null> | void;

export interface JobOptions {
  /** Longest a run may take before its lock is given up (default 10 minutes). */
  timeoutMs?: number;
}

/**
 * Runs `fn` as job `name` on at most one API instance at a time, and records the run in JobRun
 * (start, end, status, the counts `fn` returns, or the error) for the system-health page.
 *
 * Exclusivity uses a PostgreSQL transaction-level advisory lock, held by a transaction that stays
 * open (idle) for the length of the run; `fn` does its own work on other connections. When
 * another instance holds the lock the run is skipped and nothing is recorded.
 */
export async function runExclusive(
  name: string,
  fn: () => Promise<JobResult>,
  opts: JobOptions = {},
): Promise<'ran' | 'skipped' | 'failed'> {
  const timeout = opts.timeoutMs ?? 10 * 60_000;
  try {
    return await prisma.$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtext(${`linenflow:job:${name}`})) AS locked`;
        if (!row?.locked) return 'skipped' as const;
        const run = await prisma.jobRun.create({
          data: { job: name, instance: INSTANCE, status: 'RUNNING' },
        });
        try {
          const stats = (await fn()) ?? null;
          await prisma.jobRun.update({
            where: { id: run.id },
            data: {
              status: 'SUCCEEDED',
              finishedAt: new Date(),
              stats: (stats ?? undefined) as Prisma.InputJsonValue | undefined,
            },
          });
          return 'ran' as const;
        } catch (err) {
          logger.error({ err, job: name }, 'job failed');
          await prisma.jobRun.update({
            where: { id: run.id },
            data: {
              status: 'FAILED',
              finishedAt: new Date(),
              error: (err instanceof Error ? err.message : String(err)).slice(0, 500),
            },
          });
          return 'failed' as const;
        }
      },
      { timeout, maxWait: 10_000 },
    );
  } catch (err) {
    logger.error({ err, job: name }, 'job could not run');
    return 'failed';
  }
}

/**
 * Schedules `fn` every `intervalMs` (first run after `firstDelayMs`) through runExclusive.
 * Returns a function that stops the schedule (used on shutdown).
 */
export function scheduleJob(
  name: string,
  intervalMs: number,
  fn: () => Promise<JobResult>,
  firstDelayMs = 60_000,
  opts: JobOptions = {},
): () => void {
  let running = false;
  const tick = () => {
    if (running) return; // a slow run is never overlapped by the next tick on this instance
    running = true;
    void runExclusive(name, fn, opts).finally(() => {
      running = false;
    });
  };
  const first = setTimeout(tick, firstDelayMs);
  const timer = setInterval(tick, intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Deletes JobRun rows older than `days` (keeps the health history bounded). */
export async function purgeJobRuns(days = 30): Promise<number> {
  const { count } = await prisma.jobRun.deleteMany({
    where: { startedAt: { lt: new Date(Date.now() - days * 24 * 3600 * 1000) } },
  });
  return count;
}
