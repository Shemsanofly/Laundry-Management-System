/**
 * End-to-end order-to-cash flow through the API: catalog and prices, order, collection run,
 * receipt with a count mismatch, processing, delivery run, invoice, payments, PDFs, dashboard and
 * reports.
 */
import type request from 'supertest';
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
let driver: Session;
let driverId: string;
let f: OpsFixture;
let order: any;
let invoice: any;
const year = new Date().getUTCFullYear();

function pdf(res: { status: number; headers: Record<string, string>; body: Buffer }) {
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toContain('application/pdf');
  expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
  // Short documents fit on one page (the footer once pushed out two blank extra pages).
  expect(res.body.toString('latin1').match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1);
}

const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

beforeAll(async () => {
  t = await createTenant('o2c');
  owner = await login(t.slug, t.email);
  const d = await createUser(t.tenant.id, 'driver');
  driverId = d.id;
  driver = await login(t.slug, d.email);
  f = await seedOps(owner);
});

describe('order to cash', () => {
  it('creates an order priced from the default price list', async () => {
    order = await createOrder(owner, f, t.branch.id, { sheets: 100, towels: 50 });
    expect(order.orderNumber).toBe(`ORD-${year}-000001`);
    expect(order.status).toBe('SCHEDULED_COLLECTION');
    expect(order.priceList.id).toBe(f.priceListId);
    expect(order.items.map((i: any) => i.unitPrice)).toEqual(['1500.00', '1000.00']);
    expect(order.subtotal).toBe('200000.00');
    expect(order.dueAt).not.toBeNull();
    expect(order.history).toHaveLength(1);
  });

  it('collects the linen on a run driven by the assigned driver', async () => {
    const drivers = expectStatus(await owner.auth(api().get('/api/v1/runs/drivers')), 200);
    expect(drivers.data.map((d: any) => d.id)).toContain(driverId);
    const run = expectStatus(
      await owner.auth(api().post('/api/v1/runs')).send({
        branchId: t.branch.id,
        scheduledDate: new Date().toISOString().slice(0, 10),
        driverId,
        stops: [{ orderId: order.id, type: 'COLLECTION' }],
      }),
      201,
    );
    expect(run.runNumber).toBe(`RUN-${year}-000001`);

    // The driver sees only their own runs and drives the run.
    const mine = expectStatus(await driver.auth(api().get('/api/v1/runs')), 200);
    expect(mine.data.map((r: any) => r.id)).toEqual([run.id]);
    expectStatus(await driver.auth(api().post(`/api/v1/runs/${run.id}/start`)), 200);
    const stop = run.stops[0];
    const missing = await driver
      .auth(api().post(`/api/v1/runs/${run.id}/stops/${stop.id}/complete`))
      .send({ outcome: 'COMPLETED' });
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe('COUNT_REQUIRED');
    const done = expectStatus(
      await driver
        .auth(api().post(`/api/v1/runs/${run.id}/stops/${stop.id}/complete`))
        .send({ outcome: 'COMPLETED', counts: countsFor(order, [100, 50]) }),
      200,
    );
    expect(done.status).toBe('COMPLETED');
    order = expectStatus(await owner.auth(api().get(`/api/v1/orders/${order.id}`)), 200);
    expect(order.status).toBe('COLLECTED');
    expect(order.items.map((i: any) => i.qtyCollected)).toEqual([100, 50]);
  });

  it('rejects stale versions and moves that skip the workflow', async () => {
    const stale = await owner
      .auth(api().post(`/api/v1/orders/${order.id}/transition`))
      .send({ to: 'RECEIVED', version: order.version - 1, counts: countsFor(order, [100, 50]) });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('ORDER_VERSION_CONFLICT');
    const skip = await owner
      .auth(api().post(`/api/v1/orders/${order.id}/transition`))
      .send({ to: 'WASHING', version: order.version });
    expect(skip.status).toBe(409);
    expect(skip.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('raises a shortage discrepancy when fewer pieces arrive than were collected', async () => {
    order = expectStatus(
      await owner
        .auth(api().post(`/api/v1/orders/${order.id}/transition`))
        .send({ to: 'RECEIVED', version: order.version, counts: countsFor(order, [98, 50]) }),
      200,
    );
    expect(order.status).toBe('RECEIVED');
    expect(order.subtotal).toBe('197000.00');
    expect(order.openDiscrepancies).toBe(1);
    expect(order.discrepancies[0]).toMatchObject({
      type: 'SHORTAGE',
      quantity: 2,
      checkpoint: 'RECEIVED',
      isAutomatic: true,
    });
  });

  it('processes the order and delivers it with proof of delivery', async () => {
    order = await advance(owner, order.id, TO_READY);
    expect(order.status).toBe('READY_FOR_DELIVERY');
    const run = expectStatus(
      await owner.auth(api().post('/api/v1/runs')).send({
        branchId: t.branch.id,
        scheduledDate: new Date().toISOString().slice(0, 10),
        driverId,
        stops: [{ orderId: order.id, type: 'DELIVERY' }],
      }),
      201,
    );
    const started = expectStatus(
      await driver.auth(api().post(`/api/v1/runs/${run.id}/start`)),
      200,
    );
    expect(started.stops[0].order.status).toBe('OUT_FOR_DELIVERY');
    const noName = await driver
      .auth(api().post(`/api/v1/runs/${run.id}/stops/${run.stops[0].id}/complete`))
      .send({ outcome: 'COMPLETED', counts: countsFor(order, [98, 50]) });
    expect(noName.status).toBe(400);
    expectStatus(
      await driver
        .auth(api().post(`/api/v1/runs/${run.id}/stops/${run.stops[0].id}/complete`))
        .send({
          outcome: 'COMPLETED',
          recipientName: 'Asha (housekeeping)',
          counts: countsFor(order, [98, 50]),
        }),
      200,
    );
    order = expectStatus(await owner.auth(api().get(`/api/v1/orders/${order.id}`)), 200);
    expect(order.status).toBe('DELIVERED');
    expect(order.deliveredAt).not.toBeNull();
    expect(order.stops.find((s: any) => s.type === 'DELIVERY').recipientName).toBe(
      'Asha (housekeeping)',
    );
    // Delivered matches received: no new discrepancy.
    expect(order.openDiscrepancies).toBe(1);
    const note = await binary(
      owner.auth(api().get(`/api/v1/orders/${order.id}/delivery-note.pdf`)),
    );
    pdf(note as never);
  });

  it('invoices the delivered order and issues the invoice with a gap-free number', async () => {
    const uninvoiced = expectStatus(
      await owner.auth(api().get(`/api/v1/orders?uninvoiced=true&customerId=${f.customerId}`)),
      200,
    );
    expect(uninvoiced.data.map((o: any) => o.id)).toEqual([order.id]);
    invoice = expectStatus(
      await owner
        .auth(api().post('/api/v1/invoices'))
        .send({ customerId: f.customerId, orderIds: [order.id] }),
      201,
    );
    expect(invoice.status).toBe('DRAFT');
    expect(invoice.invoiceNumber).toBeNull();
    expect(invoice.lines).toHaveLength(2);
    expect(invoice.total).toBe('197000.00');
    expect(invoice.taxTotal).toBe('0.00');

    const twice = await owner
      .auth(api().post('/api/v1/invoices'))
      .send({ customerId: f.customerId, orderIds: [order.id] });
    expect(twice.status).toBe(409);

    invoice = expectStatus(
      await owner
        .auth(api().post(`/api/v1/invoices/${invoice.id}/issue`))
        .send({ issueDate: `${year}-03-01` }),
      200,
    );
    expect(invoice.invoiceNumber).toBe(`INV-${year}-000001`);
    expect(invoice.status).toBe('ISSUED');
    expect(invoice.dueDate).toBe(`${year}-03-31`);
    expect(invoice.billingName).toBe('Hotel HTL1');
    expect(invoice.orders[0].status).toBe('COMPLETED');
    pdf((await binary(owner.auth(api().get(`/api/v1/invoices/${invoice.id}/pdf`)))) as never);
  });

  it('records payments, applies them and keeps the balance right', async () => {
    const key = `pay-${Date.now()}-a`;
    const body = {
      customerId: f.customerId,
      amount: '100000',
      method: 'MOBILE_MONEY',
      reference: 'MPESA-QWE123',
      receivedAt: new Date().toISOString(),
      idempotencyKey: key,
      allocations: [{ invoiceId: invoice.id, amount: '100000' }],
    };
    const first = expectStatus(await owner.auth(api().post('/api/v1/payments')).send(body), 201);
    expect(first.receiptNumber).toBe(`RCT-${year}-000001`);
    // A retried submission does not record the payment twice.
    const retry = expectStatus(await owner.auth(api().post('/api/v1/payments')).send(body), 201);
    expect(retry.id).toBe(first.id);

    const over = await owner.auth(api().post('/api/v1/payments')).send({
      ...body,
      amount: '500000',
      idempotencyKey: `${key}-over`,
      allocations: [{ invoiceId: invoice.id, amount: '500000' }],
    });
    expect(over.status).toBe(400);

    invoice = expectStatus(await owner.auth(api().get(`/api/v1/invoices/${invoice.id}`)), 200);
    expect(invoice.status).toBe('PARTIALLY_PAID');
    expect(invoice.balance).toBe('97000.00');

    const second = expectStatus(
      await owner.auth(api().post('/api/v1/payments')).send({
        ...body,
        amount: '100000',
        method: 'BANK_TRANSFER',
        idempotencyKey: `${key}-b`,
        allocations: [{ invoiceId: invoice.id, amount: '97000' }],
      }),
      201,
    );
    expect(second.unapplied).toBe('3000.00');
    invoice = expectStatus(await owner.auth(api().get(`/api/v1/invoices/${invoice.id}`)), 200);
    expect(invoice.status).toBe('PAID');
    expect(invoice.payments).toHaveLength(2);

    const customer = expectStatus(
      await owner.auth(api().get(`/api/v1/customers/${f.customerId}`)),
      200,
    );
    expect(customer.balance).toMatchObject({ outstanding: '0.00', unapplied: '3000.00' });

    const blocked = await owner
      .auth(api().post(`/api/v1/invoices/${invoice.id}/void`))
      .send({ reason: 'Wrong customer' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('INVOICE_HAS_PAYMENTS');

    const voided = expectStatus(
      await owner
        .auth(api().post(`/api/v1/payments/${second.id}/void`))
        .send({ reason: 'Bounced transfer' }),
      200,
    );
    expect(voided.status).toBe('VOID');
    invoice = expectStatus(await owner.auth(api().get(`/api/v1/invoices/${invoice.id}`)), 200);
    expect(invoice.status).toBe('PARTIALLY_PAID');
    expect(invoice.balance).toBe('97000.00');
    pdf((await binary(owner.auth(api().get(`/api/v1/payments/${first.id}/receipt.pdf`)))) as never);
  });

  it('shows real figures on the dashboard and in reports', async () => {
    const dash = expectStatus(await owner.auth(api().get('/api/v1/dashboard')), 200);
    expect(dash.orders.recent[0].id).toBe(order.id);
    expect(dash.quality.openDiscrepancies).toBe(1);
    expect(dash.finance.outstanding).toEqual([{ currency: 'TZS', amount: '97000.00' }]);

    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const sales = expectStatus(
      await owner.auth(api().get(`/api/v1/reports/sales?from=${from}&to=${to}`)),
      200,
    );
    expect(sales.rows[0]).toMatchObject({
      invoiceCount: 1,
      invoiced: '197000.00',
      paid: '100000.00',
      outstanding: '97000.00',
    });
    const loss = expectStatus(
      await owner.auth(api().get(`/api/v1/reports/linen-loss?from=${from}&to=${to}`)),
      200,
    );
    expect(loss.rows[0]).toMatchObject({ piecesReceived: 148, shortage: 2 });
    const aging = expectStatus(
      await owner.auth(api().get(`/api/v1/reports/aging?asOf=${year}-12-31`)),
      200,
    );
    expect(aging.rows[0].total).toBe('97000.00');
    const production = expectStatus(
      await owner.auth(api().get(`/api/v1/reports/production?from=${from}&to=${to}`)),
      200,
    );
    expect(production).toMatchObject({
      ordersCreated: 1,
      ordersDelivered: 1,
      piecesReceived: 148,
      piecesDelivered: 148,
    });
    const csv = await owner.auth(api().get(`/api/v1/reports/sales/export?from=${from}&to=${to}`));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Hotel HTL1');
  });

  it('resolves the discrepancy with an audit trail', async () => {
    const list = expectStatus(
      await owner.auth(api().get('/api/v1/discrepancies?status=OPEN')),
      200,
    );
    expect(list.data).toHaveLength(1);
    const resolved = expectStatus(
      await owner
        .auth(api().post(`/api/v1/discrepancies/${list.data[0].id}/resolve`))
        .send({ status: 'WRITTEN_OFF', resolution: 'Hotel confirmed two sheets were never sent' }),
      200,
    );
    expect(resolved.status).toBe('WRITTEN_OFF');
    const audit = expectStatus(await owner.auth(api().get('/api/v1/audit-logs?pageSize=100')), 200);
    const actions = audit.data.map((a: any) => a.action);
    for (const a of [
      'order.created',
      'order.status_changed',
      'invoice.issued',
      'payment.recorded',
      'payment.voided',
      'discrepancy.resolved',
    ]) {
      expect(actions).toContain(a);
    }
  });
});
