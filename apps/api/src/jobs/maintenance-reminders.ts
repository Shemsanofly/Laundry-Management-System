/**
 * Reminds the people who look after machines that scheduled maintenance is coming up or overdue.
 * Runs across tenants from the API process; each machine is reminded at most once while due soon
 * and once more when overdue, for each due date.
 */
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../lib/dates.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { usersWithPermission } from '../lib/recipients.js';
import { DEFAULT_TIMEZONE } from '../modules/production/common.js';
import { notifyUsers } from '../modules/notifications/notification.service.js';

export const REMINDER_TYPE = 'machine.maintenance_due';
export const REMIND_DAYS_AHEAD = 3;
const INTERVAL_MS = 60 * 60 * 1000;

export async function sendMaintenanceReminders(now = new Date()): Promise<number> {
  const machines = await prisma.machine.findMany({
    where: {
      status: { not: 'RETIRED' },
      nextMaintenanceDue: { not: null, lte: addDays(now, REMIND_DAYS_AHEAD + 1) },
      branch: { isActive: true, tenant: { status: { in: ['TRIAL', 'ACTIVE'] } } },
      // Work already booked or under way needs no reminder.
      maintenance: {
        none: { type: { not: 'BREAKDOWN' }, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      },
    },
    select: {
      id: true,
      tenantId: true,
      branchId: true,
      code: true,
      name: true,
      nextMaintenanceDue: true,
      branch: { select: { tenant: { select: { settings: { select: { timezone: true } } } } } },
    },
    take: 2000,
  });

  let sent = 0;
  for (const m of machines) {
    const tz = m.branch.tenant.settings?.timezone ?? DEFAULT_TIMEZONE;
    const today = localDate(now, tz);
    const due = formatDateOnly(m.nextMaintenanceDue!);
    if (due > formatDateOnly(addDays(parseDateOnly(today), REMIND_DAYS_AHEAD))) continue;
    const overdue = due < today;
    const key = `${due}:${overdue ? 'overdue' : 'upcoming'}`;
    const link = `/production/machines/${m.id}`;

    const previous = await prisma.notification.findMany({
      where: { tenantId: m.tenantId, type: REMINDER_TYPE, link },
      select: { data: true },
    });
    if (previous.some((n) => (n.data as { reminderKey?: string } | null)?.reminderKey === key)) {
      continue;
    }
    const recipients = await usersWithPermission(m.tenantId, 'machines.edit', m.branchId);
    if (!recipients.length) continue;
    await notifyUsers({
      tenantId: m.tenantId,
      userIds: recipients,
      type: REMINDER_TYPE,
      severity: overdue ? 'warning' : 'info',
      title: overdue
        ? `Maintenance overdue: ${m.name} (${m.code})`
        : `Maintenance due soon: ${m.name} (${m.code})`,
      body: overdue
        ? `Scheduled maintenance was due on ${due}.`
        : `Scheduled maintenance is due on ${due}.`,
      link,
      data: { machineId: m.id, dueDate: due, reminderKey: key },
      params: {
        machine: m.name,
        code: m.code,
        date: due,
        ...(overdue ? { context: 'overdue' } : {}),
      },
    });
    sent += 1;
  }
  return sent;
}

/** Starts the hourly reminder run; returns a function that stops it. */
export function startMaintenanceReminders(): () => void {
  const run = () => {
    sendMaintenanceReminders().then(
      (sent) => {
        if (sent) logger.info({ sent }, 'maintenance reminders sent');
      },
      (err: unknown) => logger.error({ err }, 'maintenance reminder run failed'),
    );
  };
  const first = setTimeout(run, 60_000);
  const timer = setInterval(run, INTERVAL_MS);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
