/**
 * Customer-portal flows: portal accounts managed by staff, collection requests scheduled into
 * orders, delivery confirmation with signatures, complaints with internal notes, billing views and
 * the monthly report.
 */
import type request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { PASSWORD, api, createTenant, createUser, login, type Session } from './helpers.js';
import {
  TO_READY,
  advance,
  countsFor,
  createOrder,
  expectStatus,
  seedOps,
  type OpsFixture,
} from './ops-fixtures.js';

/** A 1×1 transparent PNG, as the driver app would send a captured signature. */
const SIGNATURE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

const daysAhead = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let driver: Session;
let driverId: string;
let f: OpsFixture;
let portal: Session;
let portalUserId: string;

async function notificationTypes(s: Session): Promise<string[]> {
  const res = expectStatus(await s.auth(api().get('/api/v1/notifications?pageSize=100')), 200);
  return res.data.map((n: { type: string }) => n.type);
}

/** Receives an order at the counter, processes it and delivers it on a run with a signature. */
async function deliveredOrder(sheets = 4, towels = 2) {
  const order = await createOrder(owner, f, t.branch.id, {
    initialStatus: 'RECEIVED',
    sheets,
    towels,
  });
  const ready = await advance(owner, order.id, TO_READY);
  const run = expectStatus(
    await owner.auth(api().post('/api/v1/runs')).send({
      branchId: t.branch.id,
      scheduledDate: daysAhead(0),
      driverId,
      stops: [{ orderId: order.id, type: 'DELIVERY' }],
    }),
    201,
  );
  expectStatus(await driver.auth(api().post(`/api/v1/runs/${run.id}/start`)), 200);
  expectStatus(
    await driver.auth(api().post(`/api/v1/runs/${run.id}/stops/${run.stops[0].id}/complete`)).send({
      outcome: 'COMPLETED',
      recipientName: 'Mwanaisha (housekeeping)',
      counts: countsFor(ready, [sheets, towels]),
      signature: SIGNATURE,
    }),
    200,
  );
  return { orderId: order.id as string, stopId: run.stops[0].id as string };
}

beforeAll(async () => {
  t = await createTenant('portal');
  owner = await login(t.slug, t.email);
  f = await seedOps(owner, 'SHH');
  const d = await createUser(t.tenant.id, 'driver', { branchIds: [t.branch.id] });
  driverId = d.id;
  driver = await login(t.slug, d.email);
});

describe('portal accounts', () => {
  it('staff create a portal account from the customer profile', async () => {
    const created = expectStatus(
      await owner.auth(api().post(`/api/v1/customers/${f.customerId}/portal-users`)).send({
        name: 'Zuhura Ali',
        email: 'zuhura@shh.example.test',
        jobTitle: 'Housekeeping manager',
        password: PASSWORD,
        locale: 'sw',
      }),
      201,
    );
    portalUserId = created.id;
    expect(created.role.name).toBeTruthy();
    const list = expectStatus(
      await owner.auth(api().get(`/api/v1/customers/${f.customerId}/portal-users`)),
      200,
    );
    expect(list.map((u: { id: string }) => u.id)).toEqual([portalUserId]);
    // Portal accounts stay out of the staff user list.
    const staff = expectStatus(await owner.auth(api().get('/api/v1/users?pageSize=100')), 200);
    expect(staff.data.some((u: { id: string }) => u.id === portalUserId)).toBe(false);
    expect((await owner.auth(api().get(`/api/v1/users/${portalUserId}`))).status).toBe(404);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: t.tenant.id, action: 'portal_user.created', entityId: portalUserId },
    });
    expect(audit).not.toBeNull();

    portal = await login(t.slug, 'zuhura@shh.example.test');
    const account = expectStatus(await portal.auth(api().get('/api/v1/portal/account')), 200);
    expect(account.customer.id).toBe(f.customerId);
  });

  it('refuses staff roles for portal accounts and duplicate emails', async () => {
    const staffRole = await prisma.role.findUniqueOrThrow({
      where: { tenantId_key: { tenantId: t.tenant.id, key: 'branch_manager' } },
    });
    const res = await owner
      .auth(api().post(`/api/v1/customers/${f.customerId}/portal-users`))
      .send({
        name: 'Mallory',
        email: 'm@shh.example.test',
        password: PASSWORD,
        roleId: staffRole.id,
      });
    expect(res.status).toBe(400);
    const dup = await owner
      .auth(api().post(`/api/v1/customers/${f.customerId}/portal-users`))
      .send({ name: 'Again', email: 'zuhura@shh.example.test', password: PASSWORD });
    expect(dup.status).toBe(409);
  });

  it('disabling an account signs it out; a password reset revokes its sessions', async () => {
    const other = expectStatus(
      await owner.auth(api().post(`/api/v1/customers/${f.customerId}/portal-users`)).send({
        name: 'Juma Said',
        email: 'juma@shh.example.test',
        password: PASSWORD,
      }),
      201,
    );
    const s = await login(t.slug, 'juma@shh.example.test');
    expectStatus(await s.auth(api().get('/api/v1/portal/account')), 200);
    expectStatus(
      await owner
        .auth(api().patch(`/api/v1/customers/${f.customerId}/portal-users/${other.id}`))
        .send({ status: 'DISABLED' }),
      200,
    );
    expect((await s.auth(api().get('/api/v1/portal/account'))).status).toBe(401);
    expectStatus(
      await owner
        .auth(api().patch(`/api/v1/customers/${f.customerId}/portal-users/${other.id}`))
        .send({ status: 'ACTIVE' }),
      200,
    );
    const again = await login(t.slug, 'juma@shh.example.test');
    expectStatus(
      await owner
        .auth(
          api().post(`/api/v1/customers/${f.customerId}/portal-users/${other.id}/reset-password`),
        )
        .send({ password: 'Another-horse-77' }),
      204,
    );
    expect((await again.auth(api().get('/api/v1/portal/account'))).status).toBe(401);
    await login(t.slug, 'juma@shh.example.test', 'Another-horse-77');
  });

  it('enforces the plan user limit', async () => {
    const small = await createTenant('portal-lim', 'starter');
    const plan = await prisma.subscription.findFirst({
      where: { tenantId: small.tenant.id },
      include: { plan: true },
    });
    const limit = plan?.plan.maxUsers ?? 0;
    const so = await login(small.slug, small.email);
    const customer = expectStatus(
      await so.auth(api().post('/api/v1/customers')).send({ code: 'LIM', name: 'Limit Hotel' }),
      201,
    );
    const existing = await prisma.user.count({
      where: { tenantId: small.tenant.id, deletedAt: null },
    });
    for (let i = existing; i < limit; i++) {
      await createUser(small.tenant.id, 'customer', { customerId: customer.id });
    }
    const res = await so
      .auth(api().post(`/api/v1/customers/${customer.id}/portal-users`))
      .send({ name: 'One too many', email: 'over@lim.example.test', password: PASSWORD });
    expect(res.status).toBe(402);
  });
});

describe('collection requests', () => {
  let requestId: string;

  it('the customer requests a collection; staff are notified', async () => {
    const past = await portal
      .auth(api().post('/api/v1/portal/collection-requests'))
      .send({ requestedDate: '2020-01-01', lines: [] });
    expect(past.status).toBe(400);
    const created = expectStatus(
      await portal.auth(api().post('/api/v1/portal/collection-requests')).send({
        locationId: f.locationId,
        requestedDate: daysAhead(2),
        timeWindow: 'MORNING',
        notes: 'Conference weekend: extra sheets',
        lines: [
          { linenCategoryId: f.sheetId, quantity: 120 },
          { linenCategoryId: f.towelId, quantity: 60 },
        ],
      }),
      201,
    );
    requestId = created.id;
    expect(created.requestNumber).toMatch(/^REQ-\d{4}-\d{6}$/);
    expect(created.status).toBe('REQUESTED');
    expect(created.estimatedPieces).toBe(180);
    expect(await notificationTypes(owner)).toContain('collection.requested');

    const staffList = expectStatus(
      await owner.auth(api().get('/api/v1/collection-requests?status=REQUESTED')),
      200,
    );
    expect(staffList.data.map((r: { id: string }) => r.id)).toContain(requestId);
  });

  it('scheduling creates the collection order in the same step', async () => {
    const req = expectStatus(
      await owner.auth(api().get(`/api/v1/collection-requests/${requestId}`)),
      200,
    );
    const scheduled = expectStatus(
      await owner.auth(api().post(`/api/v1/collection-requests/${requestId}/schedule`)).send({
        version: req.version,
        branchId: t.branch.id,
        items: [
          { serviceId: f.serviceId, linenCategoryId: f.sheetId, qtyExpected: 120 },
          { serviceId: f.serviceId, linenCategoryId: f.towelId, qtyExpected: 60 },
        ],
      }),
      200,
    );
    expect(scheduled.status).toBe('SCHEDULED');
    expect(scheduled.order.status).toBe('SCHEDULED_COLLECTION');
    const order = expectStatus(
      await owner.auth(api().get(`/api/v1/orders/${scheduled.order.id}`)),
      200,
    );
    expect(order.customer.id).toBe(f.customerId);
    expect(order.location.id).toBe(f.locationId);

    const again = await owner
      .auth(api().post(`/api/v1/collection-requests/${requestId}/schedule`))
      .send({
        version: scheduled.version,
        branchId: t.branch.id,
        items: [{ serviceId: f.serviceId, linenCategoryId: f.sheetId, qtyExpected: 1 }],
      });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REQUEST_NOT_PENDING');
    expect(
      await prisma.laundryOrder.count({
        where: { tenantId: t.tenant.id, customerId: f.customerId },
      }),
    ).toBe(1);

    const mine = expectStatus(
      await portal.auth(api().get(`/api/v1/portal/collection-requests/${requestId}`)),
      200,
    );
    expect(mine.order.orderNumber).toBe(order.orderNumber);
    expect(await notificationTypes(portal)).toContain('portal.request_scheduled');
    const cancel = await portal.auth(
      api().post(`/api/v1/portal/collection-requests/${requestId}/cancel`),
    );
    expect(cancel.status).toBe(409);
  });

  it('a stale version is refused and the request is left untouched', async () => {
    const r = expectStatus(
      await portal
        .auth(api().post('/api/v1/portal/collection-requests'))
        .send({ requestedDate: daysAhead(3) }),
      201,
    );
    const res = await owner
      .auth(api().post(`/api/v1/collection-requests/${r.id}/decline`))
      .send({ version: r.version + 5, reason: 'No driver that day' });
    expect(res.status).toBe(409);
    const declined = expectStatus(
      await owner
        .auth(api().post(`/api/v1/collection-requests/${r.id}/decline`))
        .send({ version: r.version, reason: 'No driver that day' }),
      200,
    );
    expect(declined.status).toBe('DECLINED');
    const seen = expectStatus(
      await portal.auth(api().get(`/api/v1/portal/collection-requests/${r.id}`)),
      200,
    );
    expect(seen.declineReason).toBe('No driver that day');
    expect(await notificationTypes(portal)).toContain('portal.request_declined');
  });

  it('the customer can cancel a pending request', async () => {
    const r = expectStatus(
      await portal
        .auth(api().post('/api/v1/portal/collection-requests'))
        .send({ requestedDate: daysAhead(4) }),
      201,
    );
    const cancelled = expectStatus(
      await portal.auth(api().post(`/api/v1/portal/collection-requests/${r.id}/cancel`)),
      200,
    );
    expect(cancelled.status).toBe('CANCELLED');
  });
});

describe('deliveries', () => {
  let delivered: { orderId: string; stopId: string };

  it('shows the delivery with its signature and notifies each milestone once', async () => {
    delivered = await deliveredOrder();
    const detail = expectStatus(
      await portal.auth(api().get(`/api/v1/portal/orders/${delivered.orderId}`)),
      200,
    );
    expect(detail.status).toBe('DELIVERED');
    expect(detail.canConfirm).toBe(true);
    expect(detail.deliveries).toHaveLength(1);
    expect(detail.deliveries[0].recipientName).toBe('Mwanaisha (housekeeping)');
    expect(detail.deliveries[0].signatureUrl).toBeTruthy();
    expect(detail.timeline.map((e: { status: string }) => e.status)).toContain('DELIVERED');

    const sig = await binary(
      portal.auth(api().get(`/api/v1/portal/deliveries/${delivered.stopId}/signature`)),
    );
    expect(sig.status).toBe(200);
    expect(sig.headers['content-type']).toContain('image/png');

    const note = await binary(
      portal.auth(api().get(`/api/v1/portal/orders/${delivered.orderId}/delivery-note.pdf`)),
    );
    expect(note.status).toBe(200);
    expect((note.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const types = await notificationTypes(portal);
    expect(types.filter((x) => x === 'portal.order_ready')).toHaveLength(1);
    expect(types.filter((x) => x === 'portal.order_delivered')).toHaveLength(1);

    const deliveries = expectStatus(await portal.auth(api().get('/api/v1/portal/deliveries')), 200);
    expect(deliveries.data.map((d: { stopId: string }) => d.stopId)).toContain(delivered.stopId);
  });

  it('the customer confirms a delivery exactly once', async () => {
    const noNote = await portal
      .auth(api().post(`/api/v1/portal/orders/${delivered.orderId}/confirm-delivery`))
      .send({ confirmation: 'DISPUTED' });
    expect(noNote.status).toBe(422);
    const ok = expectStatus(
      await portal
        .auth(api().post(`/api/v1/portal/orders/${delivered.orderId}/confirm-delivery`))
        .send({ confirmation: 'CONFIRMED' }),
      200,
    );
    expect(ok.customerConfirmation).toBe('CONFIRMED');
    expect(ok.canConfirm).toBe(false);
    const twice = await portal
      .auth(api().post(`/api/v1/portal/orders/${delivered.orderId}/confirm-delivery`))
      .send({ confirmation: 'DISPUTED', note: 'Changed my mind' });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('DELIVERY_ALREADY_CONFIRMED');
  });

  it('an order still in progress cannot be confirmed', async () => {
    const order = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const res = await portal
      .auth(api().post(`/api/v1/portal/orders/${order.id}/confirm-delivery`))
      .send({ confirmation: 'CONFIRMED' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ORDER_NOT_DELIVERED');
    const active = expectStatus(
      await portal.auth(api().get('/api/v1/portal/orders?view=active')),
      200,
    );
    expect(active.data.map((o: { id: string }) => o.id)).toContain(order.id);
  });

  it('a disputed delivery opens a high-priority complaint for staff', async () => {
    const other = await deliveredOrder(3, 1);
    const disputed = expectStatus(
      await portal
        .auth(api().post(`/api/v1/portal/orders/${other.orderId}/confirm-delivery`))
        .send({ confirmation: 'DISPUTED', note: 'Two sheets missing from the bag' }),
      200,
    );
    expect(disputed.customerConfirmation).toBe('DISPUTED');
    const complaints = expectStatus(
      await owner.auth(api().get(`/api/v1/complaints?customerId=${f.customerId}`)),
      200,
    );
    const c = complaints.data.find(
      (x: { order: { id: string } | null }) => x.order?.id === other.orderId,
    );
    expect(c.priority).toBe('HIGH');
    expect(c.source).toBe('PORTAL');
    expect(await notificationTypes(owner)).toContain('delivery.disputed');
  });
});

describe('complaints', () => {
  let complaintId: string;

  it('a customer complaint gets a public reply and an internal note the customer never sees', async () => {
    const created = expectStatus(
      await portal.auth(api().post('/api/v1/portal/complaints')).send({
        category: 'QUALITY',
        subject: 'Stains on pillow cases',
        description: 'Several pillow cases came back with yellow stains.',
      }),
      201,
    );
    complaintId = created.id;
    expect(created.complaintNumber).toMatch(/^CMP-\d{4}-\d{6}$/);
    expect(await notificationTypes(owner)).toContain('complaint.new');

    const staff = expectStatus(
      await owner.auth(api().get(`/api/v1/complaints/${complaintId}`)),
      200,
    );
    expectStatus(
      await owner
        .auth(api().post(`/api/v1/complaints/${complaintId}/messages`))
        .send({ body: 'Batch 14 was washed with the old detergent.', isInternal: true }),
      201,
    );
    const replied = expectStatus(
      await owner
        .auth(api().post(`/api/v1/complaints/${complaintId}/messages`))
        .send({ body: 'Sorry, we will rewash them today.' }),
      201,
    );
    expect(replied.status).toBe('IN_PROGRESS');
    expect(replied.messages).toHaveLength(2);
    expect(replied.version).toBeGreaterThan(staff.version);

    const seen = expectStatus(
      await portal.auth(api().get(`/api/v1/portal/complaints/${complaintId}`)),
      200,
    );
    expect(seen.messages).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain('old detergent');
    expect(seen.messages[0].author).toBeNull();
    const list = expectStatus(await portal.auth(api().get('/api/v1/portal/complaints')), 200);
    expect(list.data.find((x: { id: string }) => x.id === complaintId).messageCount).toBe(1);
    expect(await notificationTypes(portal)).toContain('complaint.reply');
  });

  it('assignment, resolution, a customer reply reopening it, and closing', async () => {
    let c = expectStatus(await owner.auth(api().get(`/api/v1/complaints/${complaintId}`)), 200);
    const manager = await createUser(t.tenant.id, 'branch_manager', { branchIds: [t.branch.id] });
    c = expectStatus(
      await owner
        .auth(api().patch(`/api/v1/complaints/${complaintId}`))
        .send({ version: c.version, assignedToId: manager.id, priority: 'HIGH' }),
      200,
    );
    expect(c.assignedTo.id).toBe(manager.id);
    const close = await owner
      .auth(api().post(`/api/v1/complaints/${complaintId}/close`))
      .send({ version: c.version });
    expect(close.status).toBe(409);
    expect(close.body.error.code).toBe('COMPLAINT_NOT_RESOLVED');
    c = expectStatus(
      await owner
        .auth(api().post(`/api/v1/complaints/${complaintId}/resolve`))
        .send({ version: c.version, resolution: 'Rewashed and returned on the next run.' }),
      200,
    );
    expect(c.status).toBe('RESOLVED');
    expect(await notificationTypes(portal)).toContain('complaint.resolved');

    const reopened = expectStatus(
      await portal
        .auth(api().post(`/api/v1/portal/complaints/${complaintId}/messages`))
        .send({ body: 'Two are still stained.' }),
      201,
    );
    expect(reopened.status).toBe('IN_PROGRESS');
    c = expectStatus(await owner.auth(api().get(`/api/v1/complaints/${complaintId}`)), 200);
    c = expectStatus(
      await owner
        .auth(api().post(`/api/v1/complaints/${complaintId}/resolve`))
        .send({ version: c.version, resolution: 'Replaced the two pillow cases.' }),
      200,
    );
    c = expectStatus(
      await owner
        .auth(api().post(`/api/v1/complaints/${complaintId}/close`))
        .send({ version: c.version }),
      200,
    );
    expect(c.status).toBe('CLOSED');
    const late = await portal
      .auth(api().post(`/api/v1/portal/complaints/${complaintId}/messages`))
      .send({ body: 'One more thing' });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('COMPLAINT_CLOSED');
    const stale = await owner
      .auth(api().patch(`/api/v1/complaints/${complaintId}`))
      .send({ version: c.version, priority: 'NORMAL' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('COMPLAINT_NOT_OPEN');
  });

  it('staff record a complaint received by phone', async () => {
    const c = expectStatus(
      await owner.auth(api().post('/api/v1/complaints')).send({
        customerId: f.customerId,
        category: 'LATE_SERVICE',
        subject: 'Delivery arrived after checkout time',
        description: 'Called the front desk at 11:40.',
      }),
      201,
    );
    expect(c.source).toBe('STAFF');
    const seen = expectStatus(
      await portal.auth(api().get(`/api/v1/portal/complaints/${c.id}`)),
      200,
    );
    expect(seen.subject).toBe('Delivery arrived after checkout time');
  });
});

describe('billing, agreements and reports', () => {
  it('shows issued invoices, the balance and payments; never drafts', async () => {
    const { orderId } = await deliveredOrder(2, 2);
    const draft = expectStatus(
      await owner
        .auth(api().post('/api/v1/invoices'))
        .send({ customerId: f.customerId, orderIds: [orderId] }),
      201,
    );
    let list = expectStatus(await portal.auth(api().get('/api/v1/portal/invoices')), 200);
    expect(list.data.map((i: { id: string }) => i.id)).not.toContain(draft.id);
    expect((await portal.auth(api().get(`/api/v1/portal/invoices/${draft.id}/pdf`))).status).toBe(
      404,
    );

    expectStatus(await owner.auth(api().post(`/api/v1/invoices/${draft.id}/issue`)).send({}), 200);
    list = expectStatus(await portal.auth(api().get('/api/v1/portal/invoices')), 200);
    const inv = list.data.find((i: { id: string }) => i.id === draft.id);
    expect(inv.balance).toBe(inv.total);
    expect(await notificationTypes(portal)).toContain('portal.invoice_issued');
    const pdf = await binary(portal.auth(api().get(`/api/v1/portal/invoices/${draft.id}/pdf`)));
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    expectStatus(
      await owner.auth(api().post('/api/v1/payments')).send({
        customerId: f.customerId,
        amount: '1000',
        method: 'CASH',
        receivedAt: new Date().toISOString(),
        idempotencyKey: 'portal-test-payment-1',
        allocations: [{ invoiceId: draft.id, amount: '1000' }],
      }),
      201,
    );
    const payments = expectStatus(await portal.auth(api().get('/api/v1/portal/payments')), 200);
    expect(payments.data).toHaveLength(1);
    const balance = expectStatus(await portal.auth(api().get('/api/v1/portal/balance')), 200);
    expect(Number(balance.outstanding)).toBe(Number(inv.total) - 1000);
    const overview = expectStatus(await portal.auth(api().get('/api/v1/portal/overview')), 200);
    expect(overview.balance.outstanding).toBe(balance.outstanding);
  });

  it('a portal role without billing access sees no money', async () => {
    const role = expectStatus(
      await owner.auth(api().post('/api/v1/roles')).send({
        name: 'Housekeeping (no billing)',
        audience: 'CUSTOMER',
        permissions: ['portal.view', 'portal.create'],
      }),
      201,
    );
    const u = expectStatus(
      await owner.auth(api().post(`/api/v1/customers/${f.customerId}/portal-users`)).send({
        name: 'Rehema',
        email: 'rehema@shh.example.test',
        password: PASSWORD,
        roleId: role.id,
      }),
      201,
    );
    expect(u.role.id).toBe(role.id);
    const s = await login(t.slug, 'rehema@shh.example.test');
    for (const path of ['/invoices', '/balance', '/payments']) {
      expect((await s.auth(api().get(`/api/v1/portal${path}`))).status).toBe(403);
    }
    const overview = expectStatus(await s.auth(api().get('/api/v1/portal/overview')), 200);
    expect(overview.balance).toBeNull();
    const report = expectStatus(await s.auth(api().get('/api/v1/portal/reports/monthly')), 200);
    expect(report.billing).toBeNull();
    const confirm = await s
      .auth(api().post(`/api/v1/portal/orders/${'x'.repeat(25)}/confirm-delivery`))
      .send({ confirmation: 'CONFIRMED' });
    expect(confirm.status).toBe(403);
  });

  it('lists the agreed prices and produces the monthly report in both languages', async () => {
    const contract = expectStatus(
      await owner.auth(api().post(`/api/v1/customers/${f.customerId}/contracts`)).send({
        reference: 'SHH-2026',
        title: 'Linen services 2026',
        startDate: daysAhead(-30),
        priceListId: f.priceListId,
        turnaroundHours: 48,
        maxLossRatePct: '1.5',
      }),
      201,
    );
    // Drafts stay internal until the contract is activated.
    expect(expectStatus(await portal.auth(api().get('/api/v1/portal/agreements')), 200)).toEqual(
      [],
    );
    expectStatus(
      await owner
        .auth(api().post(`/api/v1/contracts/${contract.id}/status`))
        .send({ status: 'ACTIVE' }),
      200,
    );
    const agreements = expectStatus(await portal.auth(api().get('/api/v1/portal/agreements')), 200);
    expect(agreements).toHaveLength(1);
    expect(agreements[0].priceList.items.length).toBeGreaterThan(0);

    const report = expectStatus(
      await portal.auth(api().get('/api/v1/portal/reports/monthly')),
      200,
    );
    expect(report.orders).toBeGreaterThan(0);
    expect(report.billing).not.toBeNull();
    const bad = await portal.auth(api().get('/api/v1/portal/reports/monthly?month=2026-13'));
    expect(bad.status).toBe(422);
    const pdf = await binary(portal.auth(api().get('/api/v1/portal/reports/monthly.pdf')));
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['content-disposition']).toContain('SHH-');
    expect(portalUserId).toBeTruthy();
  });
});
