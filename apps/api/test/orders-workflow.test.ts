/** Order workflow rules: holds, cancellation rights, item locking, pricing and counts. */
import { ORDER_TRANSITIONS, ORDER_STATUSES } from '@linenflow/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { billableQuantity, lineTotal } from '../src/modules/orders/orders.service.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import {
  advance,
  countsFor,
  createOrder,
  expectStatus,
  seedOps,
  type OpsFixture,
} from './ops-fixtures.js';

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let operator: Session;
let f: OpsFixture;

beforeAll(async () => {
  t = await createTenant('wf');
  owner = await login(t.slug, t.email);
  operator = await login(t.slug, (await createUser(t.tenant.id, 'laundry_operator')).email);
  f = await seedOps(owner);
});

describe('workflow table', () => {
  it('only references known statuses and never leaves a terminal state', () => {
    for (const [from, targets] of Object.entries(ORDER_TRANSITIONS)) {
      expect(ORDER_STATUSES).toContain(from);
      for (const to of targets) expect(ORDER_STATUSES).toContain(to);
    }
    expect(ORDER_TRANSITIONS.COMPLETED).toEqual([]);
    expect(ORDER_TRANSITIONS.CANCELLED).toEqual([]);
  });
});

describe('pricing', () => {
  it('applies the express surcharge and bills received pieces or weighed kilograms', () => {
    const base = {
      unitPrice: '1500',
      expressSurchargePct: '50',
      qtyExpected: 10,
      qtyCollected: 9,
      qtyReceived: 8,
      weightKg: null,
    };
    expect(lineTotal({ ...base, unit: 'PIECE' }, false).toFixed(2)).toBe('12000.00');
    expect(lineTotal({ ...base, unit: 'PIECE' }, true).toFixed(2)).toBe('18000.00');
    expect(billableQuantity({ ...base, unit: 'KG', weightKg: '12.345' }).toFixed(3)).toBe('12.345');
    // Unweighed per-kg items are estimated from the standard weight until weighed.
    expect(billableQuantity({ ...base, unit: 'KG', standardWeightKg: '0.5' }).toFixed(3)).toBe(
      '4.000',
    );
  });

  it('refuses items with no price on the customer’s list', async () => {
    const svc = expectStatus(
      await owner.auth(api().post('/api/v1/services')).send({ code: 'DRY', name: 'Dry clean' }),
      201,
    );
    const res = await owner.auth(api().post('/api/v1/orders')).send({
      customerId: f.customerId,
      branchId: t.branch.id,
      items: [{ serviceId: svc.id, linenCategoryId: f.sheetId, qtyExpected: 3 }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NO_PRICE');
  });

  it('uses the customer’s own price list before the default list', async () => {
    const list = expectStatus(
      await owner
        .auth(api().post('/api/v1/price-lists'))
        .send({ name: 'Hotel rates', currency: 'TZS', customerId: f.customerId }),
      201,
    );
    expectStatus(
      await owner.auth(api().put(`/api/v1/price-lists/${list.id}/items`)).send({
        items: [
          {
            serviceId: f.serviceId,
            linenCategoryId: f.sheetId,
            unit: 'PIECE',
            unitPrice: '1200',
            expressSurchargePct: '25',
          },
          {
            serviceId: f.serviceId,
            linenCategoryId: f.towelId,
            unit: 'PIECE',
            unitPrice: '800',
            expressSurchargePct: '25',
          },
        ],
      }),
      200,
    );
    const quote = expectStatus(
      await owner.auth(api().get(`/api/v1/price-lists/quote?customerId=${f.customerId}`)),
      200,
    );
    expect(quote.priceList.id).toBe(list.id);
    const order = await createOrder(owner, f, t.branch.id, {
      sheets: 10,
      towels: 10,
      isExpress: true,
    });
    expect(order.subtotal).toBe(String((10 * 1500 + 10 * 1000) * 1.25 * 0.8) + '.00'); // 1200·1.25 + 800·1.25
    expectStatus(
      await owner.auth(api().patch(`/api/v1/price-lists/${list.id}`)).send({ isActive: false }),
      200,
    );
  });
});

describe('holds, cancellation and item changes', () => {
  it('puts an order on hold and resumes it where it was', async () => {
    const o = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    expect(o.status).toBe('RECEIVED');
    expect(o.items.map((i: any) => i.qtyReceived)).toEqual([100, 50]);
    const held = expectStatus(
      await operator
        .auth(api().post(`/api/v1/orders/${o.id}/hold`))
        .send({ version: o.version, reason: 'Customer query' }),
      200,
    );
    expect(held).toMatchObject({ status: 'ON_HOLD', statusBeforeHold: 'RECEIVED' });
    const blocked = await operator
      .auth(api().post(`/api/v1/orders/${o.id}/transition`))
      .send({ to: 'COUNTED_SORTED', version: held.version });
    expect(blocked.status).toBe(409);
    const resumed = expectStatus(
      await operator
        .auth(api().post(`/api/v1/orders/${o.id}/resume`))
        .send({ version: held.version }),
      200,
    );
    expect(resumed.status).toBe('RECEIVED');
  });

  it('needs approval rights to cancel once washing has started', async () => {
    const o = await createOrder(owner, f, t.branch.id, { initialStatus: 'RECEIVED' });
    const washing = await advance(operator, o.id, ['COUNTED_SORTED', 'WASHING']);
    const denied = await operator
      .auth(api().post(`/api/v1/orders/${o.id}/cancel`))
      .send({ version: washing.version, reason: 'Duplicate order' });
    expect(denied.status).toBe(403);
    const cancelled = expectStatus(
      await owner
        .auth(api().post(`/api/v1/orders/${o.id}/cancel`))
        .send({ version: washing.version, reason: 'Duplicate order' }),
      200,
    );
    expect(cancelled.status).toBe('CANCELLED');
    const again = await owner
      .auth(api().post(`/api/v1/orders/${o.id}/transition`))
      .send({ to: 'DRYING', version: cancelled.version });
    expect(again.status).toBe(409);
  });

  it('locks items once washing starts and keeps counted items', async () => {
    const o = await createOrder(owner, f, t.branch.id, {
      initialStatus: 'RECEIVED',
      sheets: 5,
      towels: 5,
    });
    const removeCounted = await owner.auth(api().put(`/api/v1/orders/${o.id}/items`)).send({
      version: o.version,
      items: [
        { id: o.items[0].id, serviceId: f.serviceId, linenCategoryId: f.sheetId, qtyExpected: 5 },
      ],
    });
    expect(removeCounted.status).toBe(409);
    expect(removeCounted.body.error.code).toBe('ITEM_COUNTED');
    const washing = await advance(owner, o.id, ['COUNTED_SORTED', 'WASHING']);
    const locked = await owner.auth(api().put(`/api/v1/orders/${o.id}/items`)).send({
      version: washing.version,
      items: washing.items.map((i: any) => ({
        id: i.id,
        serviceId: f.serviceId,
        linenCategoryId: i.linenCategory.id,
        qtyExpected: 9,
      })),
    });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('ORDER_ITEMS_LOCKED');
  });

  it('corrects counts with approval and replaces the automatic discrepancy', async () => {
    let o = await createOrder(owner, f, t.branch.id, { sheets: 10, towels: 10 });
    o = expectStatus(
      await owner
        .auth(api().post(`/api/v1/orders/${o.id}/transition`))
        .send({ to: 'COLLECTED', version: o.version, counts: countsFor(o, [10, 10]) }),
      200,
    );
    o = expectStatus(
      await owner
        .auth(api().post(`/api/v1/orders/${o.id}/transition`))
        .send({ to: 'RECEIVED', version: o.version, counts: countsFor(o, [7, 10]) }),
      200,
    );
    expect(o.openDiscrepancies).toBe(1);
    const denied = await operator
      .auth(api().put(`/api/v1/orders/${o.id}/counts`))
      .send({ checkpoint: 'RECEIVED', counts: countsFor(o, [10, 10]), reason: 'Recount' });
    expect(denied.status).toBe(403);
    o = expectStatus(
      await owner.auth(api().put(`/api/v1/orders/${o.id}/counts`)).send({
        checkpoint: 'RECEIVED',
        counts: countsFor(o, [10, 10]),
        reason: 'Recount found the sheets',
      }),
      200,
    );
    expect(o.openDiscrepancies).toBe(0);
    expect(o.items[0].qtyReceived).toBe(10);
  });

  it('does not let an uninvoiced order be completed without approval', async () => {
    const o = await createOrder(owner, f, t.branch.id, {
      initialStatus: 'RECEIVED',
      sheets: 1,
      towels: 1,
    });
    let r = await advance(owner, o.id, [
      'COUNTED_SORTED',
      'WASHING',
      'DRYING',
      'QUALITY_CONTROL',
      'PACKING',
      'READY_FOR_DELIVERY',
    ]);
    r = expectStatus(
      await operator
        .auth(api().post(`/api/v1/orders/${o.id}/transition`))
        .send({ to: 'DELIVERED', version: r.version, counts: countsFor(r, [1, 1]) }),
      200,
    );
    const denied = await operator
      .auth(api().post(`/api/v1/orders/${o.id}/transition`))
      .send({ to: 'COMPLETED', version: r.version });
    expect(denied.status).toBe(403);
  });
});

describe('list filters', () => {
  it('combines status with overdue, and filters by due day and run assignment', async () => {
    const o = await createOrder(owner, f, t.branch.id, { sheets: 1, towels: 1 });
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString();
    expectStatus(
      await owner
        .auth(api().patch(`/api/v1/orders/${o.id}`))
        .send({ version: o.version, dueAt: past }),
      200,
    );
    const ids = async (qs: string) =>
      expectStatus(await owner.auth(api().get(`/api/v1/orders?pageSize=100&${qs}`)), 200).data.map(
        (r: any) => r.id,
      );
    expect(await ids('overdue=true&status=SCHEDULED_COLLECTION')).toContain(o.id);
    // The status filter still applies when combined with overdue.
    expect(await ids('overdue=true&status=WASHING')).not.toContain(o.id);
    expect(await ids(`dueOn=${past.slice(0, 10)}`)).toContain(o.id);
    expect(await ids(`dueOn=${new Date().toISOString().slice(0, 10)}`)).not.toContain(o.id);

    expect(await ids('notOnRun=true&status=SCHEDULED_COLLECTION')).toContain(o.id);
    const driver = await createUser(t.tenant.id, 'driver');
    expectStatus(
      await owner.auth(api().post('/api/v1/runs')).send({
        branchId: t.branch.id,
        scheduledDate: new Date().toISOString().slice(0, 10),
        driverId: driver.id,
        stops: [{ orderId: o.id, type: 'COLLECTION' }],
      }),
      201,
    );
    expect(await ids('notOnRun=true&status=SCHEDULED_COLLECTION')).not.toContain(o.id);
  });
});
