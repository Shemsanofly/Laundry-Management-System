/** Scheduled reminders: each rule, branch scoping, portal recipients and deduplication. */
import { beforeAll, describe, expect, it } from 'vitest';
import { runReminders } from '../src/jobs/reminders.js';
import { prisma } from '../src/lib/prisma.js';
import { createTenant, createUser } from './helpers.js';

// 12:00 in Dar es Salaam (UTC+3) on 10 March 2030.
const NOW = new Date('2030-03-10T09:00:00.000Z');
const DAY = 86_400_000;

let t: Awaited<ReturnType<typeof createTenant>>;
let tenantId: string;
let branch1: string;
let branch2: string;
let ownerId: string;
let managerB2: string;
let accountant: string;
let portalUser: string;
let otherPortalUser: string;
let customerId: string;
const ids: Record<string, string> = {};

async function notes(userId: string, type: string) {
  return prisma.notification.findMany({ where: { tenantId, userId, type } });
}

beforeAll(async () => {
  t = await createTenant('rem');
  tenantId = t.tenant.id;
  branch1 = t.branch.id;
  ownerId = t.owner.id;
  branch2 = (await prisma.branch.create({ data: { tenantId, code: 'B2', name: 'Branch two' } })).id;
  managerB2 = (await createUser(tenantId, 'branch_manager', { branchIds: [branch2] })).id;
  accountant = (await createUser(tenantId, 'accountant')).id;
  const customer = await prisma.customer.create({
    data: { tenantId, code: 'HTL', name: 'Hotel Reminder' },
  });
  customerId = customer.id;
  portalUser = (await createUser(tenantId, 'customer', { customerId })).id;
  otherPortalUser = (await createUser(tenantId, 'customer')).id;

  const order = (n: string, data: Record<string, unknown>) =>
    prisma.laundryOrder.create({
      data: {
        tenantId,
        branchId: branch1,
        orderNumber: n,
        customerId,
        currency: 'TZS',
        status: 'WASHING',
        ...data,
      },
    });
  ids.late = (await order('ORD-R-1', { dueAt: new Date(NOW.getTime() - DAY) })).id;
  ids.lateB2 = (
    await order('ORD-R-2', { branchId: branch2, dueAt: new Date(NOW.getTime() - 3600_000) })
  ).id;
  ids.delivered = (
    await order('ORD-R-3', { status: 'DELIVERED', dueAt: new Date(NOW.getTime() - DAY) })
  ).id;
  ids.notDue = (await order('ORD-R-4', { dueAt: new Date(NOW.getTime() + 30 * DAY) })).id;
  // Tomorrow 10:00 local, twice at branch 1 and once at branch 2; one the day after.
  const tomorrow = new Date('2030-03-11T07:00:00.000Z');
  for (const [n, b] of [
    ['ORD-R-5', branch1],
    ['ORD-R-6', branch1],
    ['ORD-R-7', branch2],
  ] as const) {
    await order(n, { branchId: b, status: 'SCHEDULED_COLLECTION', collectionDate: tomorrow });
  }
  await order('ORD-R-8', {
    status: 'SCHEDULED_COLLECTION',
    collectionDate: new Date('2030-03-12T07:00:00.000Z'),
  });

  ids.invoice = (
    await prisma.invoice.create({
      data: {
        tenantId,
        branchId: branch1,
        customerId,
        invoiceNumber: 'INV-R-1',
        status: 'PARTIALLY_PAID',
        currency: 'TZS',
        issueDate: new Date('2030-01-29T00:00:00.000Z'),
        dueDate: new Date('2030-02-28T00:00:00.000Z'),
        total: '150000.00',
        amountPaid: '50000.00',
      },
    })
  ).id;
  await prisma.invoice.create({
    data: {
      tenantId,
      branchId: branch1,
      customerId,
      invoiceNumber: 'INV-R-2',
      status: 'ISSUED',
      currency: 'TZS',
      dueDate: new Date('2030-03-20T00:00:00.000Z'),
      total: '1000.00',
    },
  });

  const contract = (ref: string, end: string, status: 'ACTIVE' | 'DRAFT' = 'ACTIVE') =>
    prisma.contract.create({
      data: {
        tenantId,
        customerId,
        reference: ref,
        title: `Linen service ${ref}`,
        status,
        startDate: new Date('2029-01-01T00:00:00.000Z'),
        endDate: new Date(`${end}T00:00:00.000Z`),
      },
    });
  ids.k20 = (await contract('K-20', '2030-03-30')).id;
  ids.k5 = (await contract('K-5', '2030-03-15')).id;
  await contract('K-90', '2030-06-08');
  await contract('K-DRAFT', '2030-03-15', 'DRAFT');
});

describe('scheduled reminders', () => {
  it('sends each reminder to the right people', async () => {
    const summary = await runReminders(NOW, { tenantIds: [tenantId] });
    expect(summary).toMatchObject({
      orderDelayed: 2,
      collectionUpcoming: 2,
      invoiceOverdue: 1,
      contractExpiring: 2,
    });

    // Delayed orders go to orders.approve holders who can see the branch.
    const ownerLate = await notes(ownerId, 'order.delayed');
    expect(ownerLate.map((n) => n.link).sort()).toEqual(
      [`/orders/${ids.late}`, `/orders/${ids.lateB2}`].sort(),
    );
    const managerLate = await notes(managerB2, 'order.delayed');
    expect(managerLate.map((n) => n.link)).toEqual([`/orders/${ids.lateB2}`]);
    expect(await notes(accountant, 'order.delayed')).toHaveLength(0);
    expect((ownerLate[0]!.data as { params: Record<string, unknown> }).params).toMatchObject({
      customer: 'Hotel Reminder',
    });

    // One digest per branch for tomorrow's collections.
    const ownerCollections = await notes(ownerId, 'collection.upcoming');
    expect(ownerCollections).toHaveLength(2);
    const counts = ownerCollections
      .map((n) => (n.data as { params: { count: number } }).params.count)
      .sort();
    expect(counts).toEqual([1, 2]);
    const managerCollections = await notes(managerB2, 'collection.upcoming');
    expect(managerCollections).toHaveLength(1);
    expect((managerCollections[0]!.data as { params: { count: number } }).params).toMatchObject({
      count: 1,
      date: '2030-03-11',
    });

    // Overdue invoice: staff with invoices.view and the customer's own portal users.
    const accInv = await notes(accountant, 'invoice.overdue');
    expect(accInv).toHaveLength(1);
    expect(accInv[0]!.link).toBe(`/invoices/${ids.invoice}`);
    expect((accInv[0]!.data as { params: Record<string, unknown> }).params).toMatchObject({
      invoice: 'INV-R-1',
      amount: '100,000.00',
      count: 10,
    });
    const portalInv = await notes(portalUser, 'invoice.overdue');
    expect(portalInv).toHaveLength(1);
    expect(portalInv[0]!.link).toBe(`/portal/invoices/${ids.invoice}`);
    expect(await notes(otherPortalUser, 'invoice.overdue')).toHaveLength(0);

    // Contracts ending within 30 days; the one ending in 5 days is a warning.
    const contracts = await notes(ownerId, 'contract.expiring');
    expect(contracts).toHaveLength(2);
    const k5 = contracts.find((n) => n.link?.includes(customerId) && n.title.includes('K-5'));
    expect(k5?.severity).toBe('warning');
    expect(await notes(accountant, 'contract.expiring')).toHaveLength(0);
  });

  it('does not send the same reminder twice', async () => {
    const before = await prisma.notification.count({ where: { tenantId } });
    const summary = await runReminders(new Date(NOW.getTime() + 3600_000), {
      tenantIds: [tenantId],
    });
    expect(summary).toMatchObject({
      orderDelayed: 0,
      collectionUpcoming: 0,
      invoiceOverdue: 0,
      contractExpiring: 0,
    });
    expect(await prisma.notification.count({ where: { tenantId } })).toBe(before);
  });

  it('repeats overdue invoices weekly and warns again a week before a contract ends', async () => {
    const later = new Date(NOW.getTime() + 8 * DAY);
    const summary = await runReminders(later, { tenantIds: [tenantId] });
    expect(summary.invoiceOverdue).toBe(1);
    expect(await notes(accountant, 'invoice.overdue')).toHaveLength(2);
    // K-20 now ends in 12 days (still in its first window): nothing new. K-5 has ended.
    expect(summary.contractExpiring).toBe(0);
    const evenLater = new Date(NOW.getTime() + 14 * DAY);
    expect((await runReminders(evenLater, { tenantIds: [tenantId] })).contractExpiring).toBe(1);
    // The order reminders are sent once per order, however long it stays late.
    expect(await notes(ownerId, 'order.delayed')).toHaveLength(2);
  });

  it('purges idempotency records older than the retention period', async () => {
    const old = await prisma.idempotencyRecord.create({
      data: {
        tenantId,
        userId: ownerId,
        key: 'reminder-test-old-key',
        method: 'POST',
        path: '/x',
        requestHash: '0'.repeat(64),
        createdAt: new Date(Date.now() - 30 * DAY),
      },
    });
    const fresh = await prisma.idempotencyRecord.create({
      data: {
        tenantId,
        userId: ownerId,
        key: 'reminder-test-new-key',
        method: 'POST',
        path: '/x',
        requestHash: '0'.repeat(64),
      },
    });
    const summary = await runReminders(new Date(), { tenantIds: [tenantId], purge: true });
    expect(summary.idempotencyPurged).toBeGreaterThanOrEqual(1);
    expect(await prisma.idempotencyRecord.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.idempotencyRecord.findUnique({ where: { id: fresh.id } })).not.toBeNull();
  });
});
