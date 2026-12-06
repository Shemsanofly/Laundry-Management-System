/**
 * Cross-tenant and cross-branch access attempts against the Phase 2 resources. Tenant A's owner,
 * who holds every permission, targets identifiers that belong to tenant B. Every attempt must
 * fail without changing or revealing B's data.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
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

let a: Awaited<ReturnType<typeof createTenant>>;
let b: Awaited<ReturnType<typeof createTenant>>;
let ownerA: Session;
let fA: OpsFixture;
let fB: OpsFixture;
const B: Record<string, string> = {};
let aDriverId: string;
let aOrderId: string;

const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  a = await createTenant('opiso-a');
  b = await createTenant('opiso-b');
  ownerA = await login(a.slug, a.email);
  const ownerB = await login(b.slug, b.email);
  fA = await seedOps(ownerA, 'HTLA');
  fB = await seedOps(ownerB, 'HTLB');
  aDriverId = (await createUser(a.tenant.id, 'driver')).id;
  aOrderId = (await createOrder(ownerA, fA, a.branch.id)).id;

  // Tenant B: a delivered, invoiced and paid order; an order with a discrepancy; a planned run.
  const delivered = await createOrder(ownerB, fB, b.branch.id, {
    initialStatus: 'RECEIVED',
    sheets: 2,
    towels: 2,
  });
  const ready = await advance(ownerB, delivered.id, TO_READY);
  expectStatus(
    await ownerB
      .auth(api().post(`/api/v1/orders/${delivered.id}/transition`))
      .send({ to: 'DELIVERED', version: ready.version, counts: countsFor(ready, [2, 2]) }),
    200,
  );
  const invoice = expectStatus(
    await ownerB
      .auth(api().post('/api/v1/invoices'))
      .send({ customerId: fB.customerId, orderIds: [delivered.id] }),
    201,
  );
  expectStatus(await ownerB.auth(api().post(`/api/v1/invoices/${invoice.id}/issue`)).send({}), 200);
  const payment = expectStatus(
    await ownerB.auth(api().post('/api/v1/payments')).send({
      customerId: fB.customerId,
      amount: '1000',
      method: 'CASH',
      receivedAt: new Date().toISOString(),
      idempotencyKey: `iso-b-${Date.now()}`,
      allocations: [{ invoiceId: invoice.id, amount: '1000' }],
    }),
    201,
  );
  const received = await createOrder(ownerB, fB, b.branch.id, { initialStatus: 'RECEIVED' });
  const withDiscrepancy = expectStatus(
    await ownerB
      .auth(api().post(`/api/v1/orders/${received.id}/discrepancies`))
      .send({ orderItemId: received.items[0].id, type: 'DAMAGED', quantity: 1, note: 'Torn hem' }),
    201,
  );
  const discrepancy = withDiscrepancy.discrepancies[0];
  const scheduled = await createOrder(ownerB, fB, b.branch.id);
  const bDriver = await createUser(b.tenant.id, 'driver');
  const run = expectStatus(
    await ownerB.auth(api().post('/api/v1/runs')).send({
      branchId: b.branch.id,
      scheduledDate: today(),
      driverId: bDriver.id,
      stops: [{ orderId: scheduled.id, type: 'COLLECTION' }],
    }),
    201,
  );
  const vehicle = expectStatus(
    await ownerB.auth(api().post('/api/v1/vehicles')).send({ registration: 'T 123 ABC' }),
    201,
  );
  const contract = expectStatus(
    await ownerB.auth(api().post(`/api/v1/customers/${fB.customerId}/contracts`)).send({
      reference: 'CTR-B-1',
      title: 'Annual linen service',
      startDate: today(),
      priceListId: fB.priceListId,
    }),
    201,
  );
  Object.assign(B, {
    customer: fB.customerId,
    location: fB.locationId,
    service: fB.serviceId,
    category: fB.sheetId,
    priceList: fB.priceListId,
    order: delivered.id,
    receivedOrder: received.id,
    receivedItem: received.items[0].id,
    scheduledOrder: scheduled.id,
    invoice: invoice.id,
    payment: payment.id,
    discrepancy: discrepancy.id,
    run: run.id,
    stop: run.stops[0].id,
    driver: bDriver.id,
    vehicle: vehicle.id,
    contract: contract.id,
  });
});

describe('reading another tenant’s records', () => {
  it.each([
    ['customer', () => `/api/v1/customers/${B.customer}`],
    ['customer locations', () => `/api/v1/customers/${B.customer}/locations`],
    ['order', () => `/api/v1/orders/${B.order}`],
    ['delivery note', () => `/api/v1/orders/${B.order}/delivery-note.pdf`],
    ['invoice', () => `/api/v1/invoices/${B.invoice}`],
    ['invoice PDF', () => `/api/v1/invoices/${B.invoice}/pdf`],
    ['payment', () => `/api/v1/payments/${B.payment}`],
    ['receipt', () => `/api/v1/payments/${B.payment}/receipt.pdf`],
    ['run', () => `/api/v1/runs/${B.run}`],
    ['price list', () => `/api/v1/price-lists/${B.priceList}`],
    ['contract', () => `/api/v1/contracts/${B.contract}`],
  ])('cannot read the %s (404)', async (_name, url) => {
    const res = await ownerA.auth(api().get(url()));
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('HTLB');
  });

  it('cannot quote prices or list open invoices for another tenant’s customer', async () => {
    expect(
      (await ownerA.auth(api().get(`/api/v1/price-lists/quote?customerId=${B.customer}`))).status,
    ).toBe(404);
    const open = await ownerA.auth(
      api().get(`/api/v1/payments/open-invoices?customerId=${B.customer}`),
    );
    expect(open.status).toBe(404);
  });

  it('never lists another tenant’s records', async () => {
    const lists: [string, string][] = [
      ['/api/v1/customers', B.customer!],
      ['/api/v1/orders', B.order!],
      ['/api/v1/orders/board', B.receivedOrder!],
      ['/api/v1/invoices', B.invoice!],
      ['/api/v1/payments', B.payment!],
      ['/api/v1/runs', B.run!],
      ['/api/v1/vehicles', B.vehicle!],
      ['/api/v1/contracts', B.contract!],
      ['/api/v1/price-lists', B.priceList!],
      ['/api/v1/discrepancies', B.discrepancy!],
      ['/api/v1/services', B.service!],
      ['/api/v1/linen-categories', B.category!],
      ['/api/v1/runs/drivers', B.driver!],
    ];
    for (const [url, id] of lists) {
      const res = expectStatus<any>(await ownerA.auth(api().get(url)), 200);
      expect(JSON.stringify(res), url).not.toContain(id);
    }
    const search = expectStatus<any>(await ownerA.auth(api().get('/api/v1/search?q=HTLB')), 200);
    expect(search.results).toEqual([]);
  });

  it('keeps another tenant’s money out of the dashboard and reports', async () => {
    const dash = expectStatus<any>(await ownerA.auth(api().get('/api/v1/dashboard')), 200);
    expect(dash.finance.outstanding).toEqual([]);
    expect(dash.finance.invoicedThisMonth).toEqual([]);
    const from = today().slice(0, 8) + '01';
    const sales = expectStatus<any>(
      await ownerA.auth(api().get(`/api/v1/reports/sales?from=${from}&to=${today()}`)),
      200,
    );
    expect(JSON.stringify(sales)).not.toContain('HTLB');
  });
});

describe('changing another tenant’s records', () => {
  it.each([
    [
      'update the customer',
      () => api().patch(`/api/v1/customers/${B.customer}`),
      { name: 'Taken over' },
    ],
    ['delete the customer', () => api().delete(`/api/v1/customers/${B.customer}`), undefined],
    [
      'update a location',
      () => api().patch(`/api/v1/customers/${B.customer}/locations/${B.location}`),
      { name: 'Taken over' },
    ],
    [
      'move the order',
      () => api().post(`/api/v1/orders/${B.receivedOrder}/transition`),
      { to: 'COUNTED_SORTED', version: 1 },
    ],
    [
      'hold the order',
      () => api().post(`/api/v1/orders/${B.receivedOrder}/hold`),
      { version: 1, reason: 'Hijack' },
    ],
    [
      'cancel the order',
      () => api().post(`/api/v1/orders/${B.scheduledOrder}/cancel`),
      { version: 1, reason: 'Hijack' },
    ],
    [
      'report a discrepancy',
      () => api().post(`/api/v1/orders/${B.receivedOrder}/discrepancies`),
      () => ({ orderItemId: B.receivedItem, type: 'LOST', quantity: 1 }),
    ],
    [
      'resolve a discrepancy',
      () => api().post(`/api/v1/discrepancies/${B.discrepancy}/resolve`),
      { status: 'WRITTEN_OFF', resolution: 'Written off' },
    ],
    [
      'void the invoice',
      () => api().post(`/api/v1/invoices/${B.invoice}/void`),
      { reason: 'Hijack attempt' },
    ],
    [
      'void the payment',
      () => api().post(`/api/v1/payments/${B.payment}/void`),
      { reason: 'Hijack attempt' },
    ],
    ['start the run', () => api().post(`/api/v1/runs/${B.run}/start`), {}],
    [
      'complete a stop',
      () => api().post(`/api/v1/runs/${B.run}/stops/${B.stop}/complete`),
      { outcome: 'FAILED', failureReason: 'X' },
    ],
    ['cancel the run', () => api().post(`/api/v1/runs/${B.run}/cancel`), {}],
    [
      'update the vehicle',
      () => api().patch(`/api/v1/vehicles/${B.vehicle}`),
      { description: 'Mine now' },
    ],
    [
      'activate the contract',
      () => api().post(`/api/v1/contracts/${B.contract}/status`),
      { status: 'ACTIVE' },
    ],
    [
      'replace price list items',
      () => api().put(`/api/v1/price-lists/${B.priceList}/items`),
      { items: [] },
    ],
  ])('cannot %s (404)', async (_name, req, body) => {
    const payload = typeof body === 'function' ? body() : body;
    const res = await ownerA.auth(req()).send(payload as object);
    expect(res.status).toBe(404);
  });

  it('left tenant B’s records unchanged', async () => {
    expect(await prisma.customer.findUnique({ where: { id: B.customer } })).toMatchObject({
      name: 'Hotel HTLB',
      isActive: true,
    });
    expect(await prisma.laundryOrder.findUnique({ where: { id: B.receivedOrder } })).toMatchObject({
      status: 'RECEIVED',
    });
    expect(await prisma.laundryOrder.findUnique({ where: { id: B.scheduledOrder } })).toMatchObject(
      { status: 'SCHEDULED_COLLECTION' },
    );
    expect(await prisma.invoice.findUnique({ where: { id: B.invoice } })).toMatchObject({
      status: 'PARTIALLY_PAID',
    });
    expect(await prisma.payment.findUnique({ where: { id: B.payment } })).toMatchObject({
      status: 'RECORDED',
    });
    expect(await prisma.deliveryRun.findUnique({ where: { id: B.run } })).toMatchObject({
      status: 'PLANNED',
    });
    expect(await prisma.discrepancy.findUnique({ where: { id: B.discrepancy } })).toMatchObject({
      status: 'OPEN',
    });
    expect(await prisma.contract.findUnique({ where: { id: B.contract } })).toMatchObject({
      status: 'DRAFT',
    });
    expect(await prisma.discrepancy.count({ where: { orderId: B.receivedOrder } })).toBe(1);
    expect(await prisma.priceListItem.count({ where: { priceListId: B.priceList } })).toBe(2);
  });
});

describe('referencing another tenant’s records from your own', () => {
  const rejected = (status: number) => expect([400, 404]).toContain(status);

  it('cannot order for another tenant’s customer, service or category', async () => {
    const item = { serviceId: fA.serviceId, linenCategoryId: fA.sheetId, qtyExpected: 1 };
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/orders'))
          .send({ customerId: B.customer, branchId: a.branch.id, items: [item] })
      ).status,
    );
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/orders'))
          .send({ customerId: fA.customerId, branchId: b.branch.id, items: [item] })
      ).status,
    );
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/orders'))
          .send({
            customerId: fA.customerId,
            branchId: a.branch.id,
            locationId: B.location,
            items: [item],
          })
      ).status,
    );
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/orders'))
          .send({
            customerId: fA.customerId,
            branchId: a.branch.id,
            items: [{ ...item, serviceId: B.service }],
          })
      ).status,
    );
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/orders'))
          .send({
            customerId: fA.customerId,
            branchId: a.branch.id,
            items: [{ ...item, linenCategoryId: B.category }],
          })
      ).status,
    );
  });

  it('cannot invoice another tenant’s orders or pay another tenant’s invoices', async () => {
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/invoices'))
          .send({ customerId: fA.customerId, orderIds: [B.order] })
      ).status,
    );
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/invoices'))
          .send({ customerId: B.customer, orderIds: [B.order] })
      ).status,
    );
    const pay = await ownerA.auth(api().post('/api/v1/payments')).send({
      customerId: fA.customerId,
      amount: '500',
      method: 'CASH',
      receivedAt: new Date().toISOString(),
      idempotencyKey: `iso-a-${Date.now()}`,
      allocations: [{ invoiceId: B.invoice, amount: '500' }],
    });
    rejected(pay.status);
    expect(await prisma.payment.count({ where: { tenantId: a.tenant.id } })).toBe(0);
  });

  it('cannot plan runs with another tenant’s orders, drivers or vehicles', async () => {
    const base = {
      branchId: a.branch.id,
      scheduledDate: today(),
      driverId: aDriverId,
      stops: [{ orderId: aOrderId, type: 'COLLECTION' }],
    };
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/runs'))
          .send({ ...base, stops: [{ orderId: B.scheduledOrder, type: 'COLLECTION' }] })
      ).status,
    );
    rejected(
      (await ownerA.auth(api().post('/api/v1/runs')).send({ ...base, driverId: B.driver })).status,
    );
    rejected(
      (await ownerA.auth(api().post('/api/v1/runs')).send({ ...base, vehicleId: B.vehicle }))
        .status,
    );
    expect(await prisma.deliveryRun.count({ where: { tenantId: a.tenant.id } })).toBe(0);
  });

  it('cannot attach another tenant’s price list to a contract or customer list', async () => {
    rejected(
      (
        await ownerA.auth(api().post(`/api/v1/customers/${fA.customerId}/contracts`)).send({
          reference: 'CTR-A-1',
          title: 'Borrowed prices',
          startDate: today(),
          priceListId: B.priceList,
        })
      ).status,
    );
    rejected(
      (
        await ownerA
          .auth(api().post('/api/v1/price-lists'))
          .send({ name: 'Theirs', currency: 'TZS', customerId: B.customer })
      ).status,
    );
    rejected(
      (
        await ownerA.auth(api().put(`/api/v1/price-lists/${fA.priceListId}/items`)).send({
          items: [
            {
              serviceId: B.service,
              linenCategoryId: B.category,
              unit: 'PIECE',
              unitPrice: '1',
              expressSurchargePct: '0',
            },
          ],
        })
      ).status,
    );
  });
});

describe('branch restrictions inside a tenant', () => {
  it('hides orders, runs and invoices of branches the user is not assigned to', async () => {
    const other = expectStatus(
      await ownerA
        .auth(api().post('/api/v1/branches'))
        .send({ name: 'Paje', code: 'PJE', city: 'Paje' }),
      201,
    );
    const manager = await login(
      a.slug,
      (await createUser(a.tenant.id, 'branch_manager', { branchIds: [other.id] })).email,
    );
    expect((await manager.auth(api().get(`/api/v1/orders/${aOrderId}`))).status).toBe(404);
    const list = expectStatus<any>(await manager.auth(api().get('/api/v1/orders')), 200);
    expect(list.data.map((o: any) => o.id)).not.toContain(aOrderId);
    const create = await manager.auth(api().post('/api/v1/orders')).send({
      customerId: fA.customerId,
      branchId: a.branch.id,
      items: [{ serviceId: fA.serviceId, linenCategoryId: fA.sheetId, qtyExpected: 1 }],
    });
    expect([400, 403, 404]).toContain(create.status);
    const transition = await manager
      .auth(api().post(`/api/v1/orders/${aOrderId}/transition`))
      .send({ to: 'CANCELLED', version: 1 });
    expect(transition.status).toBe(404);
  });
});
