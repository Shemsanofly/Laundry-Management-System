/**
 * Subscription lifecycle, run hourly on one API instance:
 *
 *  - ACTIVE whose paid period ended            → PAST_DUE (pastDueAt = end of the period)
 *  - PAST_DUE past the grace days              → EXPIRED
 *  - TRIALING whose trial ended                → EXPIRED
 *
 * These follow `subscriptionAccess` in @linenflow/shared, which already treats the workspace as
 * in grace / inactive at the same moments; the job makes the stored status agree and tells the
 * workspace. Owners and holders of `settings.edit` are notified in the app (each event once,
 * claimed in ReminderLog): a trial ending within TRIAL_ENDING_NOTICE_DAYS days, a payment past
 * due, and an expired subscription. Old JobRun rows are purged once a day.
 */
import { SUBSCRIPTION_GRACE_DAYS, TRIAL_ENDING_NOTICE_DAYS } from '@linenflow/shared';
import { recordAudit } from '../lib/audit.js';
import { purgeJobRuns, scheduleJob } from '../lib/jobs.js';
import { logger } from '../lib/logger.js';
import { isUniqueViolation, prisma } from '../lib/prisma.js';
import { usersWithPermission } from '../lib/recipients.js';
import { notifyUsers } from '../modules/notifications/notification.service.js';
import { realtime } from '../realtime/realtime.js';

const INTERVAL_MS = 3600_000;
const DAY_MS = 86_400_000;
const BATCH = 500;

export type SubscriptionReminderKind =
  'subscription.trial_ending' | 'subscription.past_due' | 'subscription.expired';

export interface LifecycleSummary {
  pastDue: number;
  expired: number;
  notified: number;
  jobRunsPurged: number;
}

export interface LifecycleOptions {
  /** Limit the run to these workspaces (tests). Default: every workspace. */
  tenantIds?: string[];
  /** Purge old JobRun rows. Default: once per day on unscoped runs. */
  purge?: boolean;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

async function claim(
  tenantId: string,
  kind: SubscriptionReminderKind,
  entityId: string,
  dueKey: string,
) {
  try {
    await prisma.reminderLog.create({ data: { tenantId, kind, entityId, dueKey } });
    return true;
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
}

/** Notifies the workspace's owners and settings editors once per (kind, subscription, dueKey). */
async function tell(
  sub: { id: string; tenantId: string },
  kind: SubscriptionReminderKind,
  dueKey: string,
  text: { title: string; body: string; severity: 'info' | 'warning' | 'critical' },
  params: Record<string, string | number>,
): Promise<boolean> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: sub.tenantId },
    select: { status: true },
  });
  // A suspended or cancelled workspace cannot sign in: nobody would read it.
  if (!tenant || (tenant.status !== 'TRIAL' && tenant.status !== 'ACTIVE')) return false;
  const recipients = await usersWithPermission(sub.tenantId, 'settings.edit');
  if (!recipients.length) return false;
  if (!(await claim(sub.tenantId, kind, sub.id, dueKey))) return false;
  await notifyUsers({
    tenantId: sub.tenantId,
    userIds: recipients,
    type: kind,
    severity: text.severity,
    title: text.title,
    body: text.body,
    link: '/billing',
    data: { subscriptionId: sub.id },
    params,
  });
  return true;
}

let lastPurgeDay = '';

/** One lifecycle pass. Safe to run repeatedly: transitions are conditional and notices claimed. */
export async function runSubscriptionLifecycle(
  now = new Date(),
  options: LifecycleOptions = {},
): Promise<LifecycleSummary> {
  const summary: LifecycleSummary = { pastDue: 0, expired: 0, notified: 0, jobRunsPurged: 0 };
  const scope = options.tenantIds ? { tenantId: { in: options.tenantIds } } : {};
  const graceStart = new Date(now.getTime() - SUBSCRIPTION_GRACE_DAYS * DAY_MS);

  const transition = async (
    where: object,
    status: 'PAST_DUE' | 'EXPIRED',
    extra: (s: { currentPeriodEnd: Date | null }) => object,
  ) => {
    const subs = await prisma.subscription.findMany({
      where: { ...scope, ...where },
      select: {
        id: true,
        tenantId: true,
        status: true,
        version: true,
        trialEndsAt: true,
        currentPeriodEnd: true,
      },
      take: BATCH,
    });
    const done: typeof subs = [];
    for (const s of subs) {
      // Conditional on the version: a concurrent operator change wins and is not overwritten.
      const { count } = await prisma.subscription.updateMany({
        where: { id: s.id, version: s.version },
        data: { status, version: { increment: 1 }, ...extra(s) },
      });
      if (count !== 1) continue;
      await recordAudit(prisma, {
        tenantId: s.tenantId,
        actor: { type: 'SYSTEM' },
        action: status === 'PAST_DUE' ? 'subscription.past_due' : 'subscription.expired',
        entityType: 'subscription',
        entityId: s.id,
        changes: { status: { from: s.status, to: status } },
      });
      realtime.toTenant(s.tenantId, 'tenant:changed', {});
      done.push(s);
    }
    return done;
  };

  // 1. Paid period over → past due.
  const pastDue = await transition(
    { status: 'ACTIVE', currentPeriodEnd: { lt: now } },
    'PAST_DUE',
    (s) => ({ pastDueAt: s.currentPeriodEnd }),
  );
  // 2. Grace over → expired (also catches periods that ended long ago, straight from ACTIVE above).
  const expiredPaid = await transition(
    { status: 'PAST_DUE', currentPeriodEnd: { lte: graceStart } },
    'EXPIRED',
    () => ({}),
  );
  // 3. Trial over → expired.
  const expiredTrials = await transition(
    { status: 'TRIALING', trialEndsAt: { lte: now } },
    'EXPIRED',
    () => ({}),
  );
  summary.pastDue = pastDue.length;
  summary.expired = expiredPaid.length + expiredTrials.length;

  for (const s of pastDue) {
    // Already past the grace as well: only the "expired" notice below is useful.
    if (expiredPaid.some((e) => e.id === s.id)) continue;
    const end = s.currentPeriodEnd!;
    const graceEnds = new Date(end.getTime() + SUBSCRIPTION_GRACE_DAYS * DAY_MS);
    if (
      await tell(
        s,
        'subscription.past_due',
        dayKey(end),
        {
          severity: 'warning',
          title: 'Your subscription payment is past due',
          body: `Your paid period ended on ${dayKey(end)}. Renew before ${dayKey(graceEnds)} to keep full access.`,
        },
        { date: dayKey(end), graceEnds: dayKey(graceEnds) },
      )
    )
      summary.notified += 1;
  }
  for (const s of [...expiredPaid, ...expiredTrials]) {
    const end = (s.status === 'TRIALING' ? s.trialEndsAt : s.currentPeriodEnd) ?? now;
    if (
      await tell(
        s,
        'subscription.expired',
        dayKey(end),
        {
          severity: 'critical',
          title:
            s.status === 'TRIALING' ? 'Your free trial has ended' : 'Your subscription has expired',
          body: 'The workspace is now read-only. Renew your subscription to continue working.',
        },
        // `context: trial` picks the "free trial has ended" wording in the app.
        { date: dayKey(end), ...(s.status === 'TRIALING' ? { context: 'trial' } : {}) },
      )
    )
      summary.notified += 1;
  }

  // 4. Trials ending soon.
  const ending = await prisma.subscription.findMany({
    where: {
      ...scope,
      status: 'TRIALING',
      trialEndsAt: { gt: now, lte: new Date(now.getTime() + TRIAL_ENDING_NOTICE_DAYS * DAY_MS) },
    },
    select: { id: true, tenantId: true, trialEndsAt: true },
    take: BATCH,
  });
  for (const s of ending) {
    const days = Math.max(1, Math.ceil((s.trialEndsAt!.getTime() - now.getTime()) / DAY_MS));
    if (
      await tell(
        s,
        'subscription.trial_ending',
        dayKey(s.trialEndsAt!),
        {
          severity: 'warning',
          title: `Your free trial ends in ${days} day(s)`,
          body: `The trial ends on ${dayKey(s.trialEndsAt!)}. Choose a plan to keep working without interruption.`,
        },
        { count: days, date: dayKey(s.trialEndsAt!) },
      )
    )
      summary.notified += 1;
  }

  const day = dayKey(now);
  const purge = options.purge ?? (!options.tenantIds && day !== lastPurgeDay);
  if (purge) {
    summary.jobRunsPurged = await purgeJobRuns();
    lastPurgeDay = day;
  }
  return summary;
}

/** Starts the hourly lifecycle run; returns a function that stops it. */
export function startSubscriptionLifecycle(): () => void {
  return scheduleJob(
    'subscription-lifecycle',
    INTERVAL_MS,
    async () => {
      const s = await runSubscriptionLifecycle();
      if (s.pastDue || s.expired || s.notified) logger.info(s, 'subscription lifecycle');
      return { ...s };
    },
    120_000,
  );
}
