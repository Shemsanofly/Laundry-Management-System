/**
 * Scheduled reminders, run across tenants from the API process (in-process interval; see
 * docs). Each reminder is claimed in `ReminderLog` before it is sent, so a run that repeats —
 * or two API processes — sends it once:
 *
 *  - `order.delayed`        an order is past its due time and not yet delivered → holders of
 *                           `orders.approve` at its branch, once per order.
 *  - `collection.upcoming`  tomorrow's scheduled collections → holders of `logistics.create` at
 *                           the branch, one digest per branch per day.
 *  - `invoice.overdue`      an issued, unpaid invoice is past its due date → holders of
 *                           `invoices.view`, and the customer's portal users with
 *                           `portal_billing.view`; again every 7 days while it stays overdue.
 *  - `contract.expiring`    an active contract ends within 30 days → holders of
 *                           `contracts.approve`; once at 30 days and again at 7 days.
 *
 * Dates follow each workspace's time zone (default Africa/Dar_es_Salaam).
 */
import type { PermissionKey, ReminderKind } from '@linenflow/shared';
import type { OrderStatus } from '@prisma/client';
import { addDays, formatDateOnly, localDate, parseDateOnly, zonedMidnight } from '../lib/dates.js';
import { purgeIdempotencyRecords } from '../lib/idempotency.js';
import { scheduleJob } from '../lib/jobs.js';
import { logger } from '../lib/logger.js';
import { isUniqueViolation, prisma } from '../lib/prisma.js';
import { usersWithPermission } from '../lib/recipients.js';
import { enqueueInvoiceMessage } from '../modules/messaging/messaging.service.js';
import { notifyUsers } from '../modules/notifications/notification.service.js';

const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';
const INTERVAL_MS = 30 * 60 * 1000;
const BATCH = 500;
const CONTRACT_WINDOW_DAYS = 30;
const CONTRACT_FINAL_DAYS = 7;
const INVOICE_REPEAT_DAYS = 7;

/** Orders that are finished (or cannot be late any more). */
const DONE: OrderStatus[] = ['DELIVERED', 'COMPLETED', 'CANCELLED'];

export interface ReminderSummary {
  orderDelayed: number;
  collectionUpcoming: number;
  invoiceOverdue: number;
  contractExpiring: number;
  idempotencyPurged: number;
}

/** Records that a reminder is being sent; false when it was already sent. */
async function claim(
  tenantId: string,
  kind: ReminderKind,
  entityId: string,
  dueKey: string,
): Promise<boolean> {
  try {
    await prisma.reminderLog.create({ data: { tenantId, kind, entityId, dueKey } });
    return true;
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
}

/** Sends to the recipients only if there are any and the reminder was not sent before. */
async function remind(
  tenantId: string,
  kind: ReminderKind,
  entityId: string,
  dueKey: string,
  recipients: string[],
  send: (userIds: string[]) => Promise<void>,
): Promise<boolean> {
  if (!recipients.length) return false;
  if (!(await claim(tenantId, kind, entityId, dueKey))) return false;
  await send(recipients);
  return true;
}

function money(value: { toFixed(digits: number): string }): string {
  const [int, dec] = value.toFixed(2).split('.');
  return `${int!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / 86_400_000);
}

async function delayedOrders(tenantId: string, now: Date): Promise<number> {
  const orders = await prisma.laundryOrder.findMany({
    where: { tenantId, dueAt: { lt: now }, status: { notIn: DONE } },
    select: {
      id: true,
      orderNumber: true,
      branchId: true,
      dueAt: true,
      customer: { select: { name: true } },
    },
    orderBy: { dueAt: 'asc' },
    take: BATCH,
  });
  let sent = 0;
  for (const o of orders) {
    const recipients = await usersWithPermission(tenantId, 'orders.approve', o.branchId);
    const ok = await remind(tenantId, 'order.delayed', o.id, 'due', recipients, (userIds) =>
      notifyUsers({
        tenantId,
        userIds,
        type: 'order.delayed',
        severity: 'warning',
        title: `Order ${o.orderNumber} is overdue`,
        body: `${o.customer.name}: it was due ${o.dueAt!.toISOString()} and is not delivered yet.`,
        link: `/orders/${o.id}`,
        data: { orderId: o.id },
        params: { order: o.orderNumber, customer: o.customer.name, due: o.dueAt!.toISOString() },
      }),
    );
    if (ok) sent += 1;
  }
  return sent;
}

async function upcomingCollections(tenantId: string, tz: string, now: Date): Promise<number> {
  const tomorrow = formatDateOnly(addDays(parseDateOnly(localDate(now, tz)), 1));
  const dayAfter = formatDateOnly(addDays(parseDateOnly(tomorrow), 1));
  const groups = await prisma.laundryOrder.groupBy({
    by: ['branchId'],
    where: {
      tenantId,
      status: 'SCHEDULED_COLLECTION',
      collectionDate: { gte: zonedMidnight(tomorrow, tz), lt: zonedMidnight(dayAfter, tz) },
    },
    _count: { _all: true },
  });
  let sent = 0;
  for (const g of groups) {
    const count = g._count._all;
    const recipients = await usersWithPermission(tenantId, 'logistics.create', g.branchId);
    const ok = await remind(
      tenantId,
      'collection.upcoming',
      g.branchId,
      tomorrow,
      recipients,
      (userIds) =>
        notifyUsers({
          tenantId,
          userIds,
          type: 'collection.upcoming',
          severity: 'info',
          title: `${count} collection(s) scheduled for tomorrow`,
          body: `Plan the run for ${tomorrow}.`,
          link: '/orders?status=SCHEDULED_COLLECTION',
          data: { branchId: g.branchId },
          params: { count, date: tomorrow },
        }),
    );
    if (ok) sent += 1;
  }
  return sent;
}

/** Active portal users of a customer who hold a portal permission. */
async function portalUsersWithPermission(
  tenantId: string,
  customerId: string,
  permission: PermissionKey,
): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      tenantId,
      customerId,
      status: 'ACTIVE',
      deletedAt: null,
      role: { audience: 'CUSTOMER', permissions: { some: { permissionKey: permission } } },
    },
    select: { id: true },
    take: 50,
  });
  return users.map((u) => u.id);
}

async function overdueInvoices(tenantId: string, tz: string, now: Date): Promise<number> {
  const today = localDate(now, tz);
  const invoices = await prisma.invoice.findMany({
    where: {
      tenantId,
      status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
      dueDate: { lt: parseDateOnly(today) },
    },
    select: {
      id: true,
      invoiceNumber: true,
      customerId: true,
      currency: true,
      dueDate: true,
      total: true,
      amountPaid: true,
      amountCredited: true,
      customer: { select: { name: true } },
    },
    orderBy: { dueDate: 'asc' },
    take: BATCH,
  });
  const staff = await usersWithPermission(tenantId, 'invoices.view');
  let sent = 0;
  for (const inv of invoices) {
    const due = formatDateOnly(inv.dueDate!);
    const days = daysBetween(due, today);
    // One reminder per 7-day period of being overdue.
    const dueKey = `${due}:${Math.floor((days - 1) / INVOICE_REPEAT_DAYS)}`;
    // SMS / WhatsApp to the customer's billing contacts, once per overdue period (deduplicated).
    await enqueueInvoiceMessage(tenantId, inv.id, 'invoice.overdue', dueKey);
    const portal = await portalUsersWithPermission(tenantId, inv.customerId, 'portal_billing.view');
    if (!staff.length && !portal.length) continue;
    if (!(await claim(tenantId, 'invoice.overdue', inv.id, dueKey))) continue;
    const params = {
      invoice: inv.invoiceNumber ?? '',
      customer: inv.customer.name,
      amount: money(inv.total.minus(inv.amountPaid).minus(inv.amountCredited)),
      currency: inv.currency,
      date: due,
      count: days,
    };
    const text = {
      type: 'invoice.overdue',
      severity: 'warning' as const,
      title: `Invoice ${inv.invoiceNumber} is overdue`,
      body: `${inv.customer.name}: ${inv.currency} ${params.amount} was due on ${due}.`,
      data: { invoiceId: inv.id },
      params,
    };
    if (staff.length)
      await notifyUsers({ tenantId, userIds: staff, link: `/invoices/${inv.id}`, ...text });
    if (portal.length)
      await notifyUsers({ tenantId, userIds: portal, link: `/portal/invoices/${inv.id}`, ...text });
    sent += 1;
  }
  return sent;
}

async function expiringContracts(tenantId: string, tz: string, now: Date): Promise<number> {
  const today = localDate(now, tz);
  const contracts = await prisma.contract.findMany({
    where: {
      tenantId,
      status: 'ACTIVE',
      endDate: {
        gte: parseDateOnly(today),
        lte: addDays(parseDateOnly(today), CONTRACT_WINDOW_DAYS),
      },
    },
    select: {
      id: true,
      reference: true,
      title: true,
      endDate: true,
      customerId: true,
      customer: { select: { name: true } },
    },
    take: BATCH,
  });
  if (!contracts.length) return 0;
  const recipients = await usersWithPermission(tenantId, 'contracts.approve');
  let sent = 0;
  for (const c of contracts) {
    const end = formatDateOnly(c.endDate!);
    const days = daysBetween(today, end);
    const stage = days <= CONTRACT_FINAL_DAYS ? 'd7' : 'd30';
    const ok = await remind(
      tenantId,
      'contract.expiring',
      c.id,
      `${end}:${stage}`,
      recipients,
      (userIds) =>
        notifyUsers({
          tenantId,
          userIds,
          type: 'contract.expiring',
          severity: stage === 'd7' ? 'warning' : 'info',
          title: `Contract ${c.reference} ends in ${days} day(s)`,
          body: `${c.customer.name} · ${c.title} ends on ${end}. Renew or extend it.`,
          link: `/customers/${c.customerId}?tab=contracts`,
          data: { contractId: c.id },
          params: {
            contract: c.reference,
            title: c.title,
            customer: c.customer.name,
            date: end,
            count: days,
          },
        }),
    );
    if (ok) sent += 1;
  }
  return sent;
}

let lastPurgeDay = '';

export interface ReminderRunOptions {
  /** Limit the run to these workspaces (tests). Default: every active workspace. */
  tenantIds?: string[];
  /** Purge old idempotency records now. Default: once per day on unscoped runs. */
  purge?: boolean;
}

/** Runs every reminder rule for every active workspace. Safe to run repeatedly. */
export async function runReminders(
  now = new Date(),
  options: ReminderRunOptions = {},
): Promise<ReminderSummary> {
  const summary: ReminderSummary = {
    orderDelayed: 0,
    collectionUpcoming: 0,
    invoiceOverdue: 0,
    contractExpiring: 0,
    idempotencyPurged: 0,
  };
  const tenants = await prisma.tenant.findMany({
    where: {
      status: { in: ['TRIAL', 'ACTIVE'] },
      ...(options.tenantIds ? { id: { in: options.tenantIds } } : {}),
    },
    select: { id: true, settings: { select: { timezone: true } } },
  });
  for (const t of tenants) {
    const tz = t.settings?.timezone ?? DEFAULT_TIMEZONE;
    try {
      summary.orderDelayed += await delayedOrders(t.id, now);
      summary.collectionUpcoming += await upcomingCollections(t.id, tz, now);
      summary.invoiceOverdue += await overdueInvoices(t.id, tz, now);
      summary.contractExpiring += await expiringContracts(t.id, tz, now);
    } catch (err) {
      // One workspace's failure must not stop the others.
      logger.error({ err, tenantId: t.id }, 'reminder run failed for a workspace');
    }
  }
  const day = now.toISOString().slice(0, 10);
  const purge = options.purge ?? (!options.tenantIds && day !== lastPurgeDay);
  if (purge) {
    summary.idempotencyPurged = await purgeIdempotencyRecords(now);
    lastPurgeDay = day;
  }
  return summary;
}

/** Starts the half-hourly reminder run; returns a function that stops it. */
export function startReminders(): () => void {
  return scheduleJob(
    'reminders',
    INTERVAL_MS,
    async () => {
      const s = await runReminders();
      const total = s.orderDelayed + s.collectionUpcoming + s.invoiceOverdue + s.contractExpiring;
      if (total || s.idempotencyPurged) logger.info(s, 'reminders sent');
      return { ...s };
    },
    90_000,
  );
}
