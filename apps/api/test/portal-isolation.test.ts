/**
 * Portal isolation. Customer X of tenant A holds orders, a signed delivery, requests, complaints
 * with internal notes, invoices and payments. Every portal endpoint is then attacked by:
 *  - a portal user of customer Y in the same tenant,
 *  - a portal user of a customer in tenant B,
 *  - staff tokens (which must never reach /portal),
 * and X's own portal token is pointed at staff endpoints. Nothing of X may change or leak.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { initRealtime, realtime } from '../src/realtime/realtime.js';
import { PASSWORD, api, app, createTenant, createUser, login, type Session } from './helpers.js';
import {
  TO_READY,
  advance,
  countsFor,
  createOrder,
  expectStatus,
  seedOps,
  type OpsFixture,
} from './ops-fixtures.js';

const SIGNATURE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const INTERNAL = 'Driver Hamisi admitted leaving one bag at the depot';
const daysAhead = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let a: Awaited<ReturnType<typeof createTenant>>;
let b: Awaited<ReturnType<typeof createTenant>>;
let ownerA: Session;
let ownerB: Session;
let fA: OpsFixture;
let fB: OpsFixture;
let portalX: Session;
let portalY: Session;
let portalB: Session;
let customerY: string;
const X: Record<string, string> = {};

async function portalUser(owner: Session, customerId: string, email: string) {
  expectStatus(
    await owner
      .auth(api().post(`/api/v1/customers/${customerId}/portal-users`))
      .send({ name: `Portal ${email.split('@')[0]}`, email, password: PASSWORD }),
    201,
  );
}

beforeAll(async () => {
  a = await createTenant('piso-a');
  b = await createTenant('piso-b');
  ownerA = await login(a.slug, a.email);
  ownerB = await login(b.slug, b.email);
  fA = await seedOps(ownerA, 'XHOTEL');
  fB = await seedOps(ownerB, 'BHOTEL');
  customerY = expectStatus(
    await ownerA.auth(api().post('/api/v1/customers')).send({ code: 'YLODGE', name: 'Y Lodge' }),
    201,
  ).id;
  await portalUser(ownerA, fA.customerId, 'x@portal.example.test');
  await portalUser(ownerA, customerY, 'y@portal.example.test');
  await portalUser(ownerB, fB.customerId, 'b@portal.example.test');
  portalX = await login(a.slug, 'x@portal.example.test');
  portalY = await login(a.slug, 'y@portal.example.test');
  portalB = await login(b.slug, 'b@portal.example.test');
  X.customer = fA.customerId;
  X.location = fA.locationId;

  // X: an order delivered with a signature, invoiced, issued and partly paid.
  const driverUser = await createUser(a.tenant.id, 'driver', {
    branchIds: [a.branch.id],
    email: 'hamisi@piso.example.test',
  });
  const driverS = await login(a.slug, driverUser.email);
  const order = await createOrder(ownerA, fA, a.branch.id, {
    initialStatus: 'RECEIVED',
    sheets: 3,
    towels: 2,
  });
  X.order = order.id;
  const ready = await advance(ownerA, order.id, TO_READY);
  const run = expectStatus(
    await ownerA.auth(api().post('/api/v1/runs')).send({
      branchId: a.branch.id,
      scheduledDate: daysAhead(0),
      driverId: driverUser.id,
      stops: [{ orderId: order.id, type: 'DELIVERY' }],
    }),
    201,
  );
  X.stop = run.stops[0].id;
  expectStatus(await driverS.auth(api().post(`/api/v1/runs/${run.id}/start`)), 200);
  expectStatus(
    await driverS.auth(api().post(`/api/v1/runs/${run.id}/stops/${X.stop}/complete`)).send({
      outcome: 'COMPLETED',
      recipientName: 'Front desk',
      counts: countsFor(ready, [3, 2]),
      signature: SIGNATURE,
    }),
    200,
  );
  const invoice = expectStatus(
    await ownerA
      .auth(api().post('/api/v1/invoices'))
      .send({ customerId: fA.customerId, orderIds: [order.id] }),
    201,
  );
  X.invoice = invoice.id;
  expectStatus(await ownerA.auth(api().post(`/api/v1/invoices/${invoice.id}/issue`)).send({}), 200);
  X.payment = expectStatus(
    await ownerA.auth(api().post('/api/v1/payments')).send({
      customerId: fA.customerId,
      amount: '500',
      method: 'CASH',
      receivedAt: new Date().toISOString(),
      idempotencyKey: 'piso-x-payment',
      allocations: [{ invoiceId: invoice.id, amount: '500' }],
    }),
    201,
  ).id;
  // An order still in progress.
  X.activeOrder = (await createOrder(ownerA, fA, a.branch.id)).id;

  // X: a pending request and a complaint with a public reply and an internal note.
  X.request = expectStatus(
    await portalX
      .auth(api().post('/api/v1/portal/collection-requests'))
      .send({ requestedDate: daysAhead(2), locationId: fA.locationId }),
    201,
  ).id;
  X.complaint = expectStatus(
    await portalX.auth(api().post('/api/v1/portal/complaints')).send({
      category: 'MISSING_ITEMS',
      subject: 'One bag missing',
      description: 'We received four bags instead of five.',
      orderId: order.id,
    }),
    201,
  ).id;
  expectStatus(
    await ownerA
      .auth(api().post(`/api/v1/complaints/${X.complaint}/messages`))
      .send({ body: INTERNAL, isInternal: true }),
    201,
  );
  expectStatus(
    await ownerA
      .auth(api().post(`/api/v1/complaints/${X.complaint}/messages`))
      .send({ body: 'We are tracing the bag and will call you today.' }),
    201,
  );
});

/** Every portal endpoint that addresses one of X's records. */
const targeted = () => [
  ['get', `/orders/${X.order}`],
  ['get', `/orders/${X.order}/delivery-note.pdf`],
  ['get', `/deliveries/${X.stop}/signature`],
  ['get', `/collection-requests/${X.request}`],
  ['get', `/complaints/${X.complaint}`],
  ['get', `/invoices/${X.invoice}/pdf`],
];

const lists = [
  '/account',
  '/overview',
  '/orders?view=all',
  '/deliveries',
  '/issues',
  '/collection-requests',
  '/complaints',
  '/agreements',
  '/invoices',
  '/balance',
  '/payments',
  '/reports/monthly',
];

describe('portal users of another customer or tenant', () => {
  it('get 404 for every record of customer X', async () => {
    for (const s of [portalY, portalB]) {
      for (const [, path] of targeted()) {
        const res = await s.auth(api().get(`/api/v1/portal${path}`));
        expect(res.status, path).toBe(404);
      }
    }
  });

  it('cannot change X’s records', async () => {
    for (const s of [portalY, portalB]) {
      const writes = [
        s
          .auth(api().post(`/api/v1/portal/orders/${X.order}/confirm-delivery`))
          .send({ confirmation: 'DISPUTED', note: 'Not ours' }),
        s.auth(api().post(`/api/v1/portal/collection-requests/${X.request}/cancel`)),
        s
          .auth(api().post(`/api/v1/portal/complaints/${X.complaint}/messages`))
          .send({ body: 'Hijack' }),
      ];
      for (const res of await Promise.all(writes)) expect(res.status).toBe(404);
    }
    const order = await prisma.laundryOrder.findUniqueOrThrow({ where: { id: X.order } });
    expect(order.customerConfirmation).toBeNull();
    const req = await prisma.collectionRequest.findUniqueOrThrow({ where: { id: X.request } });
    expect(req.status).toBe('REQUESTED');
    expect(await prisma.complaintMessage.count({ where: { body: 'Hijack' } })).toBe(0);
  });

  it('see none of X’s data in any list, summary or report', async () => {
    const xIds = Object.values(X);
    for (const s of [portalY, portalB]) {
      for (const path of lists) {
        const res = await s.auth(api().get(`/api/v1/portal${path}`));
        expect(res.status, path).toBe(200);
        const body = JSON.stringify(res.body);
        for (const id of xIds) expect(body, `${path} leaks ${id}`).not.toContain(id);
        expect(body, path).not.toContain('XHOTEL');
      }
    }
    const overviewY = expectStatus(await portalY.auth(api().get('/api/v1/portal/overview')), 200);
    expect(overviewY.activeOrders).toBe(0);
    expect(overviewY.openComplaints).toBe(0);
    expect(overviewY.balance.outstanding).toBe('0.00');
  });

  it('refuse foreign ids in request bodies', async () => {
    // Customer X's location and order, used by customer Y.
    const loc = await portalY
      .auth(api().post('/api/v1/portal/collection-requests'))
      .send({ requestedDate: daysAhead(2), locationId: fA.locationId });
    expect([400, 404, 422]).toContain(loc.status);
    const order = await portalY.auth(api().post('/api/v1/portal/complaints')).send({
      category: 'QUALITY',
      subject: 'Not my order',
      description: 'Trying to attach X’s order',
      orderId: X.order,
    });
    expect([400, 404, 422]).toContain(order.status);
    const invoice = await portalY.auth(api().post('/api/v1/portal/complaints')).send({
      category: 'BILLING',
      subject: 'Not my invoice',
      description: 'Trying to attach X’s invoice',
      invoiceId: X.invoice,
    });
    expect([400, 404, 422]).toContain(invoice.status);
    // Tenant A's linen category used by tenant B's customer.
    const cat = await portalB.auth(api().post('/api/v1/portal/collection-requests')).send({
      requestedDate: daysAhead(2),
      lines: [{ linenCategoryId: fA.sheetId, quantity: 10 }],
    });
    expect([400, 404, 422]).toContain(cat.status);
    expect(
      (await prisma.complaint.count({ where: { customerId: customerY } })) +
        (await prisma.collectionRequest.count({
          where: { customerId: { in: [customerY, fB.customerId] } },
        })),
    ).toBe(0);
  });

  it('cannot create records for another customer by smuggling a customerId', async () => {
    const r = expectStatus(
      await portalY
        .auth(api().post('/api/v1/portal/collection-requests'))
        .send({ requestedDate: daysAhead(2), customerId: X.customer }),
      201,
    );
    expect(r.customer.id).toBe(customerY);
    const c = expectStatus(
      await portalY.auth(api().post('/api/v1/portal/complaints')).send({
        category: 'OTHER',
        subject: 'Smuggled customer',
        description: 'Body names customer X',
        customerId: X.customer,
      }),
      201,
    );
    expect(c.customer.id).toBe(customerY);
  });
});

describe('audience separation', () => {
  it('staff tokens cannot use the portal, even the owner’s', async () => {
    for (const s of [ownerA, ownerB]) {
      for (const path of [...lists, ...targeted().map(([, p]) => p)]) {
        const res = await s.auth(api().get(`/api/v1/portal${path}`));
        expect(res.status, path).toBe(403);
      }
      const write = await s
        .auth(api().post('/api/v1/portal/complaints'))
        .send({ category: 'OTHER', subject: 'Staff', description: 'Staff posing as customer' });
      expect(write.status).toBe(403);
    }
  });

  it('portal tokens cannot use staff endpoints', async () => {
    const gets = [
      '/orders',
      `/orders/${X.order}`,
      '/customers',
      `/customers/${X.customer}`,
      `/customers/${X.customer}/portal-users`,
      '/complaints',
      `/complaints/${X.complaint}`,
      '/collection-requests',
      `/collection-requests/${X.request}`,
      '/invoices',
      `/invoices/${X.invoice}`,
      '/payments',
      '/runs',
      '/users',
      '/roles',
      '/audit-logs',
      '/dashboard',
      '/search?q=XHOTEL',
    ];
    for (const path of gets) {
      const res = await portalX.auth(api().get(`/api/v1${path}`));
      expect(res.status, path).toBe(403);
    }
    const writes = [
      portalX
        .auth(api().post(`/api/v1/complaints/${X.complaint}/messages`))
        .send({ body: 'Internal?', isInternal: true }),
      portalX.auth(api().post(`/api/v1/complaints/${X.complaint}/resolve`)).send({
        version: 1,
        resolution: 'Self-resolved',
      }),
      portalX
        .auth(api().post(`/api/v1/collection-requests/${X.request}/decline`))
        .send({ version: 1, reason: 'Self-declined' }),
      portalX.auth(api().post(`/api/v1/customers/${X.customer}/portal-users`)).send({
        name: 'Extra',
        email: 'extra@portal.example.test',
        password: PASSWORD,
      }),
    ];
    for (const res of await Promise.all(writes)) expect(res.status).toBe(403);
  });

  it('staff of another tenant cannot reach X’s complaints, requests or portal accounts', async () => {
    for (const path of [
      `/complaints/${X.complaint}`,
      `/collection-requests/${X.request}`,
      `/customers/${X.customer}/portal-users`,
    ]) {
      expect((await ownerB.auth(api().get(`/api/v1${path}`))).status, path).toBe(404);
    }
    const reply = await ownerB
      .auth(api().post(`/api/v1/complaints/${X.complaint}/messages`))
      .send({ body: 'Cross-tenant reply' });
    expect(reply.status).toBe(404);
    const create = await ownerB.auth(api().post('/api/v1/complaints')).send({
      customerId: X.customer,
      category: 'OTHER',
      subject: 'Cross-tenant',
      description: 'Complaint for another tenant’s customer',
    });
    expect([400, 404, 422]).toContain(create.status);
    const account = await ownerB
      .auth(api().post(`/api/v1/customers/${X.customer}/portal-users`))
      .send({ name: 'Intruder', email: 'intruder@portal.example.test', password: PASSWORD });
    expect(account.status).toBe(404);
    const lists = await Promise.all([
      ownerB.auth(api().get('/api/v1/complaints')),
      ownerB.auth(api().get('/api/v1/collection-requests')),
    ]);
    for (const res of lists) {
      expect(JSON.stringify(res.body)).not.toContain(X.complaint);
      expect(JSON.stringify(res.body)).not.toContain(X.request);
    }
    // Scheduling X's request onto tenant B's branch from tenant A is refused too.
    const req = expectStatus(
      await ownerA.auth(api().get(`/api/v1/collection-requests/${X.request}`)),
      200,
    );
    const foreign = await ownerA
      .auth(api().post(`/api/v1/collection-requests/${X.request}/schedule`))
      .send({
        version: req.version,
        branchId: b.branch.id,
        items: [{ serviceId: fB.serviceId, linenCategoryId: fB.sheetId, qtyExpected: 5 }],
      });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    const after = await prisma.collectionRequest.findUniqueOrThrow({ where: { id: X.request } });
    expect(after.status).toBe('REQUESTED');
    expect(after.orderId).toBeNull();
  });
});

describe('internal complaint notes', () => {
  it('never reach the customer: detail, list, notifications or another endpoint', async () => {
    const detail = expectStatus(
      await portalX.auth(api().get(`/api/v1/portal/complaints/${X.complaint}`)),
      200,
    );
    expect(detail.messages).toHaveLength(1);
    expect(detail.messages.every((m: { isInternal: boolean }) => !m.isInternal)).toBe(true);
    for (const path of [
      `/portal/complaints/${X.complaint}`,
      '/portal/complaints',
      '/portal/overview',
      '/notifications?pageSize=100',
    ]) {
      const res = await portalX.auth(api().get(`/api/v1${path}`));
      expect(JSON.stringify(res.body), path).not.toContain(INTERNAL);
      expect(JSON.stringify(res.body), path).not.toContain('Hamisi');
    }
    const staff = expectStatus(
      await ownerA.auth(api().get(`/api/v1/complaints/${X.complaint}`)),
      200,
    );
    expect(JSON.stringify(staff)).toContain(INTERNAL);
  });

  it('a portal user cannot post an internal note', async () => {
    const res = expectStatus(
      await portalX
        .auth(api().post(`/api/v1/portal/complaints/${X.complaint}/messages`))
        .send({ body: 'Marked internal by the customer', isInternal: true }),
      201,
    );
    const mine = res.messages.find(
      (m: { body: string }) => m.body === 'Marked internal by the customer',
    );
    expect(mine.isInternal).toBe(false);
    expect(mine.fromCustomer).toBe(true);
  });
});

describe('realtime rooms', () => {
  let server: HttpServer;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = createServer(app);
    initRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    await realtime.close();
    await new Promise((resolve) => server.close(resolve));
  });

  async function open(s: Session) {
    const socket = connect(url, {
      path: '/api/v1/realtime',
      auth: { token: s.token },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    const events: { event: string; payload: unknown }[] = [];
    socket.onAny((event: string, payload: unknown) => events.push({ event, payload }));
    return events;
  }

  it('portal events reach only the customer’s own users; staff events never reach the portal', async () => {
    const [x, y, pb, staffA, staffB] = await Promise.all([
      open(portalX),
      open(portalY),
      open(portalB),
      open(ownerA),
      open(ownerB),
    ]);
    expectStatus(
      await ownerA
        .auth(api().post(`/api/v1/complaints/${X.complaint}/messages`))
        .send({ body: 'Bag found, delivering this afternoon.' }),
      201,
    );
    expectStatus(
      await ownerA
        .auth(api().post(`/api/v1/complaints/${X.complaint}/messages`))
        .send({ body: 'Second internal note', isInternal: true }),
      201,
    );
    await new Promise((r) => setTimeout(r, 400));

    const names = (evs: { event: string }[]) => evs.map((e) => e.event);
    expect(names(x)).toContain('portal:changed');
    expect(names(staffA)).toContain('complaint:changed');
    // Customer Y, tenant B's customer and tenant B's staff hear nothing of it.
    expect(names(y)).not.toContain('portal:changed');
    expect(names(pb)).not.toContain('portal:changed');
    expect(names(staffB)).not.toContain('complaint:changed');
    // Portal sockets never join the workspace room.
    for (const evs of [x, y, pb]) {
      expect(names(evs)).not.toContain('complaint:changed');
      expect(JSON.stringify(evs)).not.toContain('Second internal note');
    }
  });

  it('a portal socket cannot be opened without a valid token', async () => {
    const socket = connect(url, {
      path: '/api/v1/realtime',
      auth: { token: 'not-a-token' },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    const err = await new Promise<Error>((resolve) => socket.once('connect_error', resolve));
    expect(err.message).toBe('UNAUTHENTICATED');
  });
});
