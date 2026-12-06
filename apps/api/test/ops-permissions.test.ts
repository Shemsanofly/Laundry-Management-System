/**
 * Permission bypass attempts on the Phase 2 resources. Each role calls endpoints its permissions do
 * not cover; the API must refuse them whatever the web client shows.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import {
  TO_READY,
  advance,
  countsFor,
  createOrder,
  expectStatus,
  seedOps,
  type OpsFixture,
} from './ops-fixtures.js';

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let receptionist: Session;
let operator: Session;
let qc: Session;
let accountant: Session;
let driver: Session;
let otherDriver: Session;
let f: OpsFixture;
let driverId: string;
let runId: string;
let stopId: string;
let orderId: string;
let draftInvoiceId: string;
let paymentId: string;

const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  t = await createTenant('opperm');
  owner = await login(t.slug, t.email);
  const as = async (role: Parameters<typeof createUser>[1]) => {
    const u = await createUser(t.tenant.id, role);
    return { id: u.id, session: await login(t.slug, u.email) };
  };
  receptionist = (await as('receptionist')).session;
  operator = (await as('laundry_operator')).session;
  qc = (await as('qc_officer')).session;
  accountant = (await as('accountant')).session;
  const d = await as('driver');
  driver = d.session;
  driverId = d.id;
  otherDriver = (await as('driver')).session;
  f = await seedOps(owner);

  const scheduled = await createOrder(owner, f, t.branch.id);
  orderId = scheduled.id;
  const run = expectStatus(
    await owner.auth(api().post('/api/v1/runs')).send({
      branchId: t.branch.id,
      scheduledDate: today(),
      driverId,
      stops: [{ orderId, type: 'COLLECTION' }],
    }),
    201,
  );
  runId = run.id;
  stopId = run.stops[0].id;

  const o = await createOrder(owner, f, t.branch.id, {
    initialStatus: 'RECEIVED',
    sheets: 1,
    towels: 1,
  });
  const ready = await advance(owner, o.id, TO_READY);
  expectStatus(
    await owner
      .auth(api().post(`/api/v1/orders/${o.id}/transition`))
      .send({ to: 'DELIVERED', version: ready.version, counts: countsFor(ready, [1, 1]) }),
    200,
  );
  draftInvoiceId = expectStatus(
    await owner
      .auth(api().post('/api/v1/invoices'))
      .send({ customerId: f.customerId, orderIds: [o.id] }),
    201,
  ).id;
  paymentId = expectStatus(
    await owner.auth(api().post('/api/v1/payments')).send({
      customerId: f.customerId,
      amount: '500',
      method: 'CASH',
      receivedAt: new Date().toISOString(),
      idempotencyKey: `perm-${Date.now()}`,
      allocations: [],
    }),
    201,
  ).id;
});

const item = () => ({ serviceId: f.serviceId, linenCategoryId: f.sheetId, qtyExpected: 1 });

describe('finance approvals', () => {
  it('a receptionist cannot issue or void invoices, or void payments', async () => {
    expect(
      (await receptionist.auth(api().post(`/api/v1/invoices/${draftInvoiceId}/issue`)).send({}))
        .status,
    ).toBe(403);
    expect(
      (
        await receptionist
          .auth(api().post(`/api/v1/invoices/${draftInvoiceId}/void`))
          .send({ reason: 'No reason' })
      ).status,
    ).toBe(403);
    expect(
      (
        await receptionist
          .auth(api().post(`/api/v1/payments/${paymentId}/void`))
          .send({ reason: 'No reason' })
      ).status,
    ).toBe(403);
    expect(
      (
        await receptionist
          .auth(api().post('/api/v1/invoices'))
          .send({ customerId: f.customerId, orderIds: [] })
      ).status,
    ).toBe(403);
  });

  it('a laundry operator cannot see invoices, payments or finance reports', async () => {
    for (const url of [
      '/api/v1/invoices',
      `/api/v1/invoices/${draftInvoiceId}`,
      `/api/v1/invoices/${draftInvoiceId}/pdf`,
      '/api/v1/payments',
      `/api/v1/payments/${paymentId}/receipt.pdf`,
      `/api/v1/reports/aging`,
      `/api/v1/reports/sales?from=${today()}&to=${today()}`,
    ]) {
      expect((await operator.auth(api().get(url))).status, url).toBe(403);
    }
    const dash = expectStatus<any>(await operator.auth(api().get('/api/v1/dashboard')), 200);
    expect(dash.finance).toBeNull();
    expect(dash.logistics).toBeNull();
    expect(dash.orders).not.toBeNull();
  });

  it('an accountant cannot create, move or cancel orders', async () => {
    expect(
      (
        await accountant
          .auth(api().post('/api/v1/orders'))
          .send({ customerId: f.customerId, branchId: t.branch.id, items: [item()] })
      ).status,
    ).toBe(403);
    expect(
      (
        await accountant
          .auth(api().post(`/api/v1/orders/${orderId}/transition`))
          .send({ to: 'CANCELLED', version: 1 })
      ).status,
    ).toBe(403);
    expect(
      (
        await accountant
          .auth(api().post(`/api/v1/orders/${orderId}/cancel`))
          .send({ version: 1, reason: 'Not mine' })
      ).status,
    ).toBe(403);
    expect((await accountant.auth(api().post('/api/v1/runs')).send({})).status).toBe(403);
    // …but can work with invoices.
    expectStatus(await accountant.auth(api().get(`/api/v1/invoices/${draftInvoiceId}`)), 200);
  });
});

describe('catalog, pricing and customers', () => {
  it('a QC officer cannot change prices, services or customers', async () => {
    expect(
      (await qc.auth(api().post('/api/v1/price-lists')).send({ name: 'Mine', currency: 'TZS' }))
        .status,
    ).toBe(403);
    expect(
      (await qc.auth(api().put(`/api/v1/price-lists/${f.priceListId}/items`)).send({ items: [] }))
        .status,
    ).toBe(403);
    expect(
      (await qc.auth(api().post('/api/v1/services')).send({ code: 'X1', name: 'Sneaky' })).status,
    ).toBe(403);
    expect(
      (
        await qc
          .auth(api().patch(`/api/v1/customers/${f.customerId}`))
          .send({ paymentTermsDays: 365 })
      ).status,
    ).toBe(403);
    expect((await qc.auth(api().get('/api/v1/price-lists'))).status).toBe(403);
  });

  it('a receptionist cannot approve contracts or delete customers', async () => {
    expect(
      (
        await receptionist.auth(api().post(`/api/v1/customers/${f.customerId}/contracts`)).send({
          reference: 'CTR-1',
          title: 'Self-approved',
          startDate: today(),
        })
      ).status,
    ).toBe(403);
    const contract = expectStatus(
      await owner
        .auth(api().post(`/api/v1/customers/${f.customerId}/contracts`))
        .send({ reference: 'CTR-2', title: 'Annual', startDate: today() }),
      201,
    );
    expect(
      (
        await receptionist
          .auth(api().post(`/api/v1/contracts/${contract.id}/status`))
          .send({ status: 'ACTIVE' })
      ).status,
    ).toBe(403);
    expect(
      (await receptionist.auth(api().delete(`/api/v1/customers/${f.customerId}`))).status,
    ).toBe(403);
    expect((await receptionist.auth(api().delete(`/api/v1/orders/${orderId}`))).status).toBe(403);
  });

  it('an operator cannot export reports or order lists', async () => {
    expect((await operator.auth(api().get('/api/v1/orders/export'))).status).toBe(403);
    expect(
      (
        await operator.auth(
          api().get(`/api/v1/reports/production/export?from=${today()}&to=${today()}`),
        )
      ).status,
    ).toBe(403);
  });
});

describe('drivers', () => {
  it('see only their own runs and none of the back office', async () => {
    const mine = expectStatus<any>(await driver.auth(api().get('/api/v1/runs')), 200);
    expect(mine.data.map((r: any) => r.id)).toEqual([runId]);
    const theirs = expectStatus<any>(await otherDriver.auth(api().get('/api/v1/runs')), 200);
    expect(theirs.data).toEqual([]);
    expect((await otherDriver.auth(api().get(`/api/v1/runs/${runId}`))).status).toBe(404);
    for (const url of [
      '/api/v1/orders',
      `/api/v1/orders/${orderId}`,
      '/api/v1/customers',
      '/api/v1/invoices',
      '/api/v1/price-lists',
      '/api/v1/vehicles',
    ]) {
      expect((await driver.auth(api().get(url))).status, url).toBe(403);
    }
  });

  it('cannot plan, reassign or operate another driver’s run', async () => {
    expect(
      (
        await driver.auth(api().post('/api/v1/runs')).send({
          branchId: t.branch.id,
          scheduledDate: today(),
          driverId,
          stops: [{ orderId, type: 'COLLECTION' }],
        })
      ).status,
    ).toBe(403);
    expect(
      (await driver.auth(api().patch(`/api/v1/runs/${runId}`)).send({ notes: 'Moved' })).status,
    ).toBe(403);
    expect((await driver.auth(api().post(`/api/v1/runs/${runId}/cancel`)).send({})).status).toBe(
      403,
    );
    expect([403, 404]).toContain(
      (await otherDriver.auth(api().post(`/api/v1/runs/${runId}/start`)).send({})).status,
    );
    expect([403, 404]).toContain(
      (
        await otherDriver
          .auth(api().post(`/api/v1/runs/${runId}/stops/${stopId}/complete`))
          .send({ outcome: 'FAILED', failureReason: 'Not here' })
      ).status,
    );
    // The assigned driver can start their own run.
    expectStatus(await driver.auth(api().post(`/api/v1/runs/${runId}/start`)).send({}), 200);
  });

  it('cannot move orders or record counts outside their stops', async () => {
    expect(
      (
        await driver
          .auth(api().post(`/api/v1/orders/${orderId}/transition`))
          .send({ to: 'COLLECTED', version: 1 })
      ).status,
    ).toBe(403);
    expect(
      (
        await driver
          .auth(api().put(`/api/v1/orders/${orderId}/counts`))
          .send({ version: 1, checkpoint: 'COLLECTED', counts: [], reason: 'Adjust' })
      ).status,
    ).toBe(403);
  });
});

describe('driver assignment', () => {
  it('only offers and accepts drivers who work at the run’s branch', async () => {
    const other = expectStatus(
      await owner
        .auth(api().post('/api/v1/branches'))
        .send({ name: 'Paje', code: 'PJE', city: 'Paje' }),
      201,
    );
    const elsewhere = await createUser(t.tenant.id, 'driver', { branchIds: [other.id] });
    const drivers = expectStatus(
      await owner.auth(api().get(`/api/v1/runs/drivers?branchId=${t.branch.id}`)),
      200,
    );
    const ids = drivers.data.map((d: any) => d.id);
    expect(ids).toContain(driverId);
    expect(ids).not.toContain(elsewhere.id);
    const order = await createOrder(owner, f, t.branch.id);
    const res = await owner.auth(api().post('/api/v1/runs')).send({
      branchId: t.branch.id,
      scheduledDate: today(),
      driverId: elsewhere.id,
      stops: [{ orderId: order.id, type: 'COLLECTION' }],
    });
    expect(res.status).toBe(400);
  });
});

describe('finance input rules', () => {
  it('refuses a future issue date and finds payments by receipt or reference', async () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const res = await owner
      .auth(api().post(`/api/v1/invoices/${draftInvoiceId}/issue`))
      .send({ issueDate: future });
    expect(res.status).toBe(400);
    const payment = expectStatus(await owner.auth(api().get(`/api/v1/payments/${paymentId}`)), 200);
    const found = expectStatus(
      await owner.auth(api().get(`/api/v1/payments?search=${payment.receiptNumber}`)),
      200,
    );
    expect(found.data.map((p: any) => p.id)).toEqual([paymentId]);
    const none = expectStatus(
      await owner.auth(api().get('/api/v1/payments?search=NO-SUCH-REF')),
      200,
    );
    expect(none.data).toEqual([]);
  });
});
