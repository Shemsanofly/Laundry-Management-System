/**
 * Phase 3 inventory, purchasing, expenses and utility readings: ledger maths, workflow rules,
 * cross-tenant isolation and permission bypass attempts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

let A: Awaited<ReturnType<typeof createTenant>>;
let B: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let ownerB: Session;
let supervisor: Session;
let accountant: Session;
let accountantUserId: string;
let receptionist: Session;
let driver: Session;
let operator: Session;
let manager2: Session;
let branch2: string;
let seq = 0;

const V1 = '/api/v1';

async function item(s: Session, body: Record<string, unknown> = {}) {
  seq += 1;
  return expectStatus(
    await s.auth(api().post(`${V1}/inventory/items`)).send({
      sku: `SKU-${seq}`,
      name: `Item number ${seq}`,
      category: 'DETERGENT',
      unit: 'KG',
      ...body,
    }),
    201,
  );
}

async function opening(
  s: Session,
  itemId: string,
  quantity: string,
  unitCost: string,
  branchId = A.branch.id,
) {
  return s
    .auth(api().post(`${V1}/inventory/opening`))
    .send({ branchId, itemId, quantity, unitCost });
}

async function level(itemId: string, branchId = A.branch.id) {
  return prisma.stockLevel.findFirst({ where: { tenantId: A.tenant.id, itemId, branchId } });
}

beforeAll(async () => {
  A = await createTenant('inv');
  B = await createTenant('invb');
  owner = await login(A.slug, A.email);
  ownerB = await login(B.slug, B.email);
  supervisor = await login(A.slug, (await createUser(A.tenant.id, 'production_supervisor')).email);
  const acc = await createUser(A.tenant.id, 'accountant');
  accountantUserId = acc.id;
  accountant = await login(A.slug, acc.email);
  receptionist = await login(A.slug, (await createUser(A.tenant.id, 'receptionist')).email);
  driver = await login(A.slug, (await createUser(A.tenant.id, 'driver')).email);
  operator = await login(A.slug, (await createUser(A.tenant.id, 'laundry_operator')).email);
  branch2 = (
    await prisma.branch.create({ data: { tenantId: A.tenant.id, code: 'BR2', name: 'Second' } })
  ).id;
  const mgr = await createUser(A.tenant.id, 'branch_manager', { branchIds: [branch2] });
  manager2 = await login(A.slug, mgr.email);
});

describe('inventory items', () => {
  it('creates, updates and deletes unused items; refuses duplicate SKUs', async () => {
    const i = await item(owner, { sku: 'dup-1' });
    expect(i.sku).toBe('DUP-1');
    expect(i.quantity).toBe('0.000');
    const dup = await owner
      .auth(api().post(`${V1}/inventory/items`))
      .send({ sku: 'DUP-1', name: 'Again', category: 'BLEACH', unit: 'LITRE' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('SKU_TAKEN');
    const upd = expectStatus(
      await owner.auth(api().patch(`${V1}/inventory/items/${i.id}`)).send({ reorderLevel: '5' }),
      200,
    );
    expect(upd.reorderLevel).toBe('5.000');
    expectStatus(await owner.auth(api().delete(`${V1}/inventory/items/${i.id}`)), 204);
  });

  it('refuses to delete an item with movements and to change its unit', async () => {
    const i = await item(owner);
    expectStatus(await opening(owner, i.id, '3', '100'), 201);
    const del = await owner.auth(api().delete(`${V1}/inventory/items/${i.id}`));
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('ITEM_IN_USE');
    const unit = await owner
      .auth(api().patch(`${V1}/inventory/items/${i.id}`))
      .send({ unit: 'LITRE' });
    expect(unit.status).toBe(409);
  });
});

describe('stock ledger', () => {
  it('values stock at weighted-average cost', async () => {
    const i = await item(owner);
    const open = expectStatus(await opening(owner, i.id, '10', '100'), 201);
    expect(open.movements[0]).toMatchObject({
      type: 'OPENING',
      quantity: '10.000',
      balanceAfter: '10.000',
    });
    expectStatus(
      await owner.auth(api().post(`${V1}/inventory/adjustments`)).send({
        branchId: A.branch.id,
        itemId: i.id,
        quantity: '10',
        unitCost: '200',
        reason: 'Found a full drum in the store',
      }),
      201,
    );
    const used = expectStatus(
      await owner.auth(api().post(`${V1}/inventory/consumption`)).send({
        branchId: A.branch.id,
        reason: 'Morning wash',
        items: [{ itemId: i.id, quantity: '5' }],
      }),
      201,
    );
    expect(used.movements[0]).toMatchObject({
      type: 'CONSUMPTION',
      quantity: '-5.000',
      unitCost: '150.0000',
      totalCost: '-750.00',
      balanceAfter: '15.000',
    });
    const l = await level(i.id);
    expect(l!.quantity.toFixed(3)).toBe('15.000');
    expect(l!.averageCost.toFixed(4)).toBe('150.0000');

    const detail = expectStatus(await owner.auth(api().get(`${V1}/inventory/items/${i.id}`)), 200);
    expect(detail.movementCount).toBe(3);
    expect(detail.levels[0]).toMatchObject({ quantity: '15.000', value: '2250.00' });

    const moves = expectStatus(
      await owner.auth(api().get(`${V1}/inventory/movements`)).query({ itemId: i.id }),
      200,
    );
    expect(moves.meta.total).toBe(3);
    const val = expectStatus(
      await owner.auth(api().get(`${V1}/inventory/valuation`)).query({ branchId: A.branch.id }),
      200,
    );
    expect(val.method).toBe('WEIGHTED_AVERAGE');
    expect(Number(val.total)).toBeGreaterThanOrEqual(2250);
  });

  it('allows opening stock only before the first movement at a branch', async () => {
    const i = await item(owner);
    expectStatus(await opening(owner, i.id, '4', '50'), 201);
    const again = await opening(owner, i.id, '4', '50');
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('STOCK_ALREADY_STARTED');
    // Another branch has its own opening.
    expectStatus(await opening(owner, i.id, '2', '60', branch2), 201);
  });

  it('requires inventory.approve and a reason for adjustments', async () => {
    const i = await item(owner);
    expectStatus(await opening(owner, i.id, '4', '50'), 201);
    const body = { branchId: A.branch.id, itemId: i.id, quantity: '-1', reason: 'Spilled drum' };
    expect(
      (await supervisor.auth(api().post(`${V1}/inventory/adjustments`)).send(body)).status,
    ).toBe(403);
    const noReason = await owner
      .auth(api().post(`${V1}/inventory/adjustments`))
      .send({ ...body, reason: '' });
    expect(noReason.status).toBe(422);
    const costOnOut = await owner
      .auth(api().post(`${V1}/inventory/adjustments`))
      .send({ ...body, unitCost: '10' });
    expect(costOnOut.status).toBe(422);
    const ok = expectStatus(
      await owner.auth(api().post(`${V1}/inventory/adjustments`)).send(body),
      201,
    );
    expect(ok.movements[0]).toMatchObject({
      type: 'ADJUSTMENT',
      quantity: '-1.000',
      reason: 'Spilled drum',
    });
  });

  it('refuses consumption beyond stock without partial writes', async () => {
    const a = await item(owner);
    const b = await item(owner);
    expectStatus(await opening(owner, a.id, '10', '10'), 201);
    expectStatus(await opening(owner, b.id, '1', '10'), 201);
    const res = await owner.auth(api().post(`${V1}/inventory/consumption`)).send({
      branchId: A.branch.id,
      reason: 'Night shift',
      items: [
        { itemId: a.id, quantity: '3' },
        { itemId: b.id, quantity: '2' },
      ],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await level(a.id))!.quantity.toFixed(3)).toBe('10.000');
    expect(
      await prisma.stockMovement.count({ where: { tenantId: A.tenant.id, itemId: a.id } }),
    ).toBe(1);
  });

  it('transfers stock as a paired movement at the same cost', async () => {
    const i = await item(owner);
    expectStatus(await opening(owner, i.id, '10', '120'), 201);
    const res = expectStatus(
      await owner.auth(api().post(`${V1}/inventory/transfers`)).send({
        fromBranchId: A.branch.id,
        toBranchId: branch2,
        items: [{ itemId: i.id, quantity: '4' }],
      }),
      201,
    );
    const out = res.movements.find((m: any) => m.type === 'TRANSFER_OUT');
    const inn = res.movements.find((m: any) => m.type === 'TRANSFER_IN');
    expect(out).toMatchObject({ quantity: '-4.000', unitCost: '120.0000', balanceAfter: '6.000' });
    expect(inn).toMatchObject({ quantity: '4.000', unitCost: '120.0000', balanceAfter: '4.000' });
    expect(out.transferRef).toMatch(/^TRF/);
    expect(inn.transferRef).toBe(out.transferRef);
    expect((await level(i.id, branch2))!.averageCost.toFixed(4)).toBe('120.0000');

    const same = await owner.auth(api().post(`${V1}/inventory/transfers`)).send({
      fromBranchId: A.branch.id,
      toBranchId: A.branch.id,
      items: [{ itemId: i.id, quantity: '1' }],
    });
    expect(same.status).toBe(422);
  });

  it('sends a low-stock alert once per dip', async () => {
    const i = await item(owner, { name: `Low stock probe ${Date.now()}`, reorderLevel: '5' });
    const alerts = () =>
      prisma.notification.count({
        where: { tenantId: A.tenant.id, userId: A.owner.id, title: `Low stock: ${i.name}` },
      });
    const consume = (quantity: string) =>
      owner.auth(api().post(`${V1}/inventory/consumption`)).send({
        branchId: A.branch.id,
        reason: 'Wash',
        items: [{ itemId: i.id, quantity }],
      });
    expectStatus(await opening(owner, i.id, '10', '10'), 201);
    expect(await alerts()).toBe(0);
    expectStatus(await consume('6'), 201);
    expect(await alerts()).toBe(1);
    expectStatus(await consume('1'), 201);
    expect(await alerts()).toBe(1);
    const low = expectStatus(
      await owner
        .auth(api().get(`${V1}/inventory/stock`))
        .query({ lowOnly: 'true', search: i.sku }),
      200,
    );
    expect(low.data).toHaveLength(1);
    expect(low.data[0].isLow).toBe(true);
    expectStatus(
      await owner.auth(api().post(`${V1}/inventory/adjustments`)).send({
        branchId: A.branch.id,
        itemId: i.id,
        quantity: '10',
        unitCost: '10',
        reason: 'Restocked',
      }),
      201,
    );
    expect(await alerts()).toBe(1);
    expectStatus(await consume('9'), 201);
    expect(await alerts()).toBe(2);
  });

  it('uses the branch reorder level over the item default', async () => {
    const i = await item(owner, { reorderLevel: '1' });
    expectStatus(await opening(owner, i.id, '3', '10'), 201);
    const set = expectStatus(
      await owner
        .auth(api().put(`${V1}/inventory/levels`))
        .send({ itemId: i.id, branchId: A.branch.id, reorderLevel: '5' }),
      200,
    );
    expect(set).toMatchObject({ reorderLevel: '5.000', branchReorderLevel: '5.000', isLow: true });
  });

  it('exports stock as CSV', async () => {
    const res = await owner.auth(api().get(`${V1}/inventory/stock/export`));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe(
      '"sku","item","category","unit","branch","quantity","average_cost","value","reorder_level","low"',
    );
    expect((await accountant.auth(api().get(`${V1}/inventory/stock/export`))).status).toBe(403);
  });
});

describe('suppliers and purchase orders', () => {
  let supplierId: string;
  let itemA: any;
  let itemB: any;

  beforeAll(async () => {
    supplierId = expectStatus(
      await owner
        .auth(api().post(`${V1}/suppliers`))
        .send({ code: 'chem', name: 'Coast Chemicals Ltd', paymentTermsDays: 14 }),
      201,
    ).id;
    itemA = await item(owner);
    itemB = await item(owner);
  });

  const newPo = (lines = [{ itemId: itemA.id, quantity: '10', unitCost: '1000' }]) =>
    owner
      .auth(api().post(`${V1}/purchase-orders`))
      .send({ supplierId, branchId: A.branch.id, lines });

  it('refuses duplicate supplier codes', async () => {
    const dup = await owner
      .auth(api().post(`${V1}/suppliers`))
      .send({ code: 'CHEM', name: 'Other' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CODE_TAKEN');
  });

  it('runs a purchase order from draft to closed with goods receipts', async () => {
    let po = expectStatus(await newPo(), 201);
    expect(po.poNumber).toMatch(/^PO/);
    expect(po).toMatchObject({ status: 'DRAFT', total: '10000.00', version: 1 });

    po = expectStatus(
      await owner.auth(api().patch(`${V1}/purchase-orders/${po.id}`)).send({
        version: 1,
        lines: [
          { itemId: itemA.id, quantity: '10', unitCost: '1000' },
          { itemId: itemB.id, quantity: '5', unitCost: '400' },
        ],
      }),
      200,
    );
    expect(po).toMatchObject({ total: '12000.00', lineCount: 2, version: 2 });
    const stale = await owner
      .auth(api().patch(`${V1}/purchase-orders/${po.id}`))
      .send({ version: 1, notes: 'late edit' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const early = await owner
      .auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`))
      .send({ lines: [{ lineId: po.lines[0].id, quantity: '1' }] });
    expect(early.status).toBe(409);

    po = expectStatus(
      await owner.auth(api().post(`${V1}/purchase-orders/${po.id}/approve`)).send({ version: 2 }),
      200,
    );
    expect(po.status).toBe('APPROVED');
    expect(po.approvedBy.id).toBe(A.owner.id);
    const afterApprove = await owner
      .auth(api().patch(`${V1}/purchase-orders/${po.id}`))
      .send({ version: po.version, notes: 'too late' });
    expect(afterApprove.status).toBe(409);
    expect(afterApprove.body.error.code).toBe('PO_NOT_DRAFT');

    const lineA = po.lines.find((l: any) => l.item.id === itemA.id);
    const lineB = po.lines.find((l: any) => l.item.id === itemB.id);
    const over = await owner
      .auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`))
      .send({ lines: [{ lineId: lineA.id, quantity: '11' }] });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OVER_RECEIPT');

    // A supervisor (inventory.create) can receive goods.
    po = expectStatus(
      await supervisor.auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`)).send({
        supplierRef: 'DN-551',
        lines: [
          { lineId: lineA.id, quantity: '6' },
          { lineId: lineB.id, quantity: '5' },
        ],
      }),
      201,
    );
    expect(po.status).toBe('PARTIALLY_RECEIVED');
    expect(po.receipts).toHaveLength(1);
    expect(po.receipts[0].receiptNumber).toMatch(/^GRN/);
    expect(po.receipts[0].value).toBe('8000.00');
    expect(po.receivedValue).toBe('8000.00');
    const ledger = await prisma.stockMovement.findFirst({
      where: { tenantId: A.tenant.id, itemId: itemA.id, type: 'RECEIPT' },
    });
    expect(ledger!.unitCost.toFixed(4)).toBe('1000.0000');
    expect((await level(itemA.id))!.quantity.toFixed(3)).toBe('6.000');
    // inventory.edit holders other than the receiver were told.
    expect(
      await prisma.notification.count({
        where: { tenantId: A.tenant.id, userId: A.owner.id, type: 'inventory.goods_received' },
      }),
    ).toBeGreaterThanOrEqual(1);

    const second = expectStatus(
      await owner
        .auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`))
        .send({ lines: [{ lineId: lineA.id, quantity: '2' }] }),
      201,
    );
    const numbers = second.receipts.map((r: any) => r.receiptNumber);
    expect(numbers).toHaveLength(2);
    expect(new Set(numbers).size).toBe(2);
    expect(numbers.every((n: string) => /^GRN/.test(n))).toBe(true);

    const cancel = await owner
      .auth(api().post(`${V1}/purchase-orders/${po.id}/cancel`))
      .send({ version: second.version });
    expect(cancel.status).toBe(409);
    const closed = expectStatus(
      await owner
        .auth(api().post(`${V1}/purchase-orders/${po.id}/close`))
        .send({ version: second.version }),
      200,
    );
    expect(closed.status).toBe('CLOSED');
    const late = await owner
      .auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`))
      .send({ lines: [{ lineId: lineA.id, quantity: '1' }] });
    expect(late.status).toBe(409);
  });

  it('receives a full order and cancels untouched ones', async () => {
    let po = expectStatus(await newPo([{ itemId: itemB.id, quantity: '2', unitCost: '400' }]), 201);
    po = expectStatus(
      await owner.auth(api().post(`${V1}/purchase-orders/${po.id}/approve`)).send({ version: 1 }),
      200,
    );
    po = expectStatus(
      await owner
        .auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`))
        .send({ lines: [{ lineId: po.lines[0].id, quantity: '2' }] }),
      201,
    );
    expect(po.status).toBe('RECEIVED');
    const close = await owner
      .auth(api().post(`${V1}/purchase-orders/${po.id}/close`))
      .send({ version: po.version });
    expect(close.status).toBe(409);

    const draft = expectStatus(await newPo(), 201);
    const cancelled = expectStatus(
      await owner.auth(api().post(`${V1}/purchase-orders/${draft.id}/cancel`)).send({ version: 1 }),
      200,
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelledAt).not.toBeNull();
  });

  it('refuses to delete a supplier or item in use', async () => {
    const del = await owner.auth(api().delete(`${V1}/suppliers/${supplierId}`));
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('SUPPLIER_IN_USE');
    const unused = expectStatus(
      await owner.auth(api().post(`${V1}/suppliers`)).send({ code: 'TMP', name: 'Temporary' }),
      201,
    );
    expectStatus(await owner.auth(api().delete(`${V1}/suppliers/${unused.id}`)), 204);
    const draftOnly = await item(owner);
    expectStatus(await newPo([{ itemId: draftOnly.id, quantity: '1', unitCost: '1' }]), 201);
    expect((await owner.auth(api().delete(`${V1}/inventory/items/${draftOnly.id}`))).status).toBe(
      409,
    );
  });

  it('lets the accountant read but not approve or receive', async () => {
    const po = expectStatus(await newPo(), 201);
    expectStatus(await accountant.auth(api().get(`${V1}/purchase-orders/${po.id}`)), 200);
    expect(
      (
        await accountant
          .auth(api().post(`${V1}/purchase-orders/${po.id}/approve`))
          .send({ version: 1 })
      ).status,
    ).toBe(403);
    expect(
      (
        await accountant
          .auth(api().post(`${V1}/purchase-orders/${po.id}/receipts`))
          .send({ lines: [{ lineId: po.lines[0].id, quantity: '1' }] })
      ).status,
    ).toBe(403);
  });
});

describe('expenses', () => {
  const body = {
    category: 'FUEL',
    description: 'Diesel for the boiler',
    amount: '150000',
    expenseDate: '2026-11-20',
    paymentMethod: 'CASH',
  };

  it('runs submit, reject, resubmit and approve', async () => {
    const e = expectStatus(
      await owner.auth(api().post(`${V1}/expenses`)).send({ ...body, branchId: A.branch.id }),
      201,
    );
    expect(e.expenseNumber).toMatch(/^EXP/);
    expect(e).toMatchObject({
      status: 'PENDING',
      amount: '150000.00',
      version: 1,
      isLinked: false,
    });
    expect(
      await prisma.notification.count({
        where: { tenantId: A.tenant.id, userId: accountantUserId, type: 'expense.submitted' },
      }),
    ).toBeGreaterThanOrEqual(1);

    const noReason = await accountant
      .auth(api().post(`${V1}/expenses/${e.id}/reject`))
      .send({ version: 1 });
    expect(noReason.status).toBe(422);
    const rejected = expectStatus(
      await accountant
        .auth(api().post(`${V1}/expenses/${e.id}/reject`))
        .send({ version: 1, reason: 'Attach the fuel receipt' }),
      200,
    );
    expect(rejected).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Attach the fuel receipt',
    });

    const resubmitted = expectStatus(
      await owner
        .auth(api().patch(`${V1}/expenses/${e.id}`))
        .send({ version: rejected.version, reference: 'RCPT-77' }),
      200,
    );
    expect(resubmitted).toMatchObject({
      status: 'PENDING',
      rejectionReason: null,
      reference: 'RCPT-77',
    });
    const stale = await accountant
      .auth(api().post(`${V1}/expenses/${e.id}/approve`))
      .send({ version: rejected.version });
    expect(stale.status).toBe(409);
    const approved = expectStatus(
      await accountant
        .auth(api().post(`${V1}/expenses/${e.id}/approve`))
        .send({ version: resubmitted.version }),
      200,
    );
    expect(approved.status).toBe('APPROVED');
    expect(approved.approvedBy.id).toBe(accountantUserId);

    const edit = await owner
      .auth(api().patch(`${V1}/expenses/${e.id}`))
      .send({ version: approved.version, amount: '1' });
    expect(edit.status).toBe(409);
    expect((await owner.auth(api().delete(`${V1}/expenses/${e.id}`))).status).toBe(409);
  });

  it('refuses future dates and deletes pending expenses', async () => {
    const future = await owner
      .auth(api().post(`${V1}/expenses`))
      .send({ ...body, expenseDate: '2099-01-01' });
    expect(future.status).toBe(400);
    const e = expectStatus(await owner.auth(api().post(`${V1}/expenses`)).send(body), 201);
    expect(e.branch).toBeNull();
    expectStatus(await owner.auth(api().delete(`${V1}/expenses/${e.id}`)), 204);
  });

  it('locks amount, category and machine of maintenance costs', async () => {
    const machine = await prisma.machine.create({
      data: {
        tenantId: A.tenant.id,
        branchId: A.branch.id,
        code: 'W1',
        name: 'Washer 1',
        type: 'WASHER',
      },
    });
    const job = await prisma.maintenanceRecord.create({
      data: { tenantId: A.tenant.id, machineId: machine.id, type: 'BREAKDOWN', title: 'Door seal' },
    });
    const linked = await prisma.expense.create({
      data: {
        tenantId: A.tenant.id,
        expenseNumber: `EXP-LINK-${Date.now()}`,
        category: 'MAINTENANCE',
        description: 'Door seal replacement',
        amount: '80000',
        expenseDate: new Date('2026-11-25'),
        branchId: A.branch.id,
        machineId: machine.id,
        maintenanceId: job.id,
        submittedById: A.owner.id,
      },
    });
    for (const change of [{ amount: '1' }, { category: 'OTHER' }, { machineId: null }]) {
      const res = await owner
        .auth(api().patch(`${V1}/expenses/${linked.id}`))
        .send({ version: 1, ...change });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EXPENSE_LINKED');
    }
    const ok = expectStatus(
      await owner
        .auth(api().patch(`${V1}/expenses/${linked.id}`))
        .send({ version: 1, reference: 'INV-9' }),
      200,
    );
    expect(ok).toMatchObject({
      isLinked: true,
      maintenanceId: job.id,
      machine: { id: machine.id },
    });
    expect((await owner.auth(api().delete(`${V1}/expenses/${linked.id}`))).status).toBe(409);
  });

  it('lists with totals and exports CSV', async () => {
    const list = expectStatus(
      await accountant.auth(api().get(`${V1}/expenses`)).query({ category: 'FUEL' }),
      200,
    );
    expect(list.data.length).toBeGreaterThanOrEqual(1);
    expect(Number(list.totals.amount)).toBeGreaterThanOrEqual(Number(list.totals.approved));
    const csv = await accountant.auth(api().get(`${V1}/expenses/export`));
    expect(csv.status).toBe(200);
    expect(csv.text.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe(
      '"expense_number","date","category","description","branch","supplier","machine","currency","amount","status","payment_method","reference","submitted_by","approved_by"',
    );
    expect((await receptionist.auth(api().get(`${V1}/expenses/export`))).status).toBe(403);
  });

  it('confines branch-restricted users to their branches', async () => {
    const head = expectStatus(
      await owner
        .auth(api().post(`${V1}/expenses`))
        .send({ ...body, description: 'Head office rent', category: 'RENT' }),
      201,
    );
    const noBranch = await manager2.auth(api().post(`${V1}/expenses`)).send(body);
    expect(noBranch.status).toBe(400);
    const otherBranch = await manager2
      .auth(api().post(`${V1}/expenses`))
      .send({ ...body, branchId: A.branch.id });
    expect(otherBranch.status).toBe(404);
    const mine = expectStatus(
      await manager2.auth(api().post(`${V1}/expenses`)).send({ ...body, branchId: branch2 }),
      201,
    );
    const list = expectStatus(await manager2.auth(api().get(`${V1}/expenses`)), 200);
    expect(list.data.every((e: any) => e.branch?.id === branch2)).toBe(true);
    expect(list.data.some((e: any) => e.id === mine.id)).toBe(true);
    expect((await manager2.auth(api().get(`${V1}/expenses/${head.id}`))).status).toBe(404);
    expect(
      (await manager2.auth(api().post(`${V1}/expenses/${mine.id}/approve`)).send({ version: 1 }))
        .status,
    ).toBe(403);
    // Approvers see workspace-wide expenses.
    expectStatus(await accountant.auth(api().get(`${V1}/expenses/${head.id}`)), 200);
  });
});

describe('utility readings', () => {
  const read = (s: Session, readingDate: string, meterValue: string, type = 'ELECTRICITY') =>
    s
      .auth(api().post(`${V1}/utility-readings`))
      .send({ branchId: A.branch.id, type, readingDate, meterValue });

  it('keeps meters in order and computes consumption', async () => {
    expectStatus(await read(owner, '2025-11-01', '1000'), 201);
    const last = expectStatus(await read(owner, '2025-11-11', '1150'), 201);
    expect(last).toMatchObject({ unit: 'kWh', consumption: '150.00', daysSincePrevious: 10 });

    const tooHigh = await read(owner, '2025-11-05', '1200');
    expect(tooHigh.status).toBe(409);
    expect(tooHigh.body.error.code).toBe('METER_OUT_OF_ORDER');
    expect((await read(owner, '2025-11-05', '900')).status).toBe(409);
    const dup = await read(owner, '2025-11-01', '1000');
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('READING_EXISTS');
    expect((await read(owner, '2099-01-01', '5000')).status).toBe(400);

    // An operator (production.edit) can record readings.
    const mid = expectStatus(await read(operator, '2025-11-05', '1080'), 201);
    expect(mid).toMatchObject({ consumption: '80.00', daysSincePrevious: 4 });

    const list = expectStatus(
      await accountant.auth(api().get(`${V1}/utility-readings`)).query({
        branchId: A.branch.id,
        type: 'ELECTRICITY',
        from: '2025-11-02',
        to: '2025-11-30',
      }),
      200,
    );
    expect(list.data.map((r: any) => [r.readingDate, r.consumption])).toEqual([
      ['2025-11-11', '70.00'],
      ['2025-11-05', '80.00'],
    ]);

    const summary = expectStatus(
      await accountant
        .auth(api().get(`${V1}/utility-readings/summary`))
        .query({ branchId: A.branch.id, from: '2025-11-01', to: '2025-11-30' }),
      200,
    );
    expect(summary.source).toBe('MEASURED');
    expect(summary.rows).toEqual([
      expect.objectContaining({
        type: 'ELECTRICITY',
        unit: 'kWh',
        consumption: '150.00',
        readings: 2,
      }),
    ]);

    const notLatest = await owner.auth(api().delete(`${V1}/utility-readings/${mid.id}`));
    expect(notLatest.status).toBe(409);
    expect(notLatest.body.error.code).toBe('READING_NOT_LATEST');
    expectStatus(await owner.auth(api().delete(`${V1}/utility-readings/${last.id}`)), 204);
  });

  it('checks read and write permissions', async () => {
    expect((await driver.auth(api().get(`${V1}/utility-readings`))).status).toBe(403);
    expect((await receptionist.auth(api().get(`${V1}/utility-readings`))).status).toBe(403);
    expect((await read(receptionist, '2025-10-01', '1')).status).toBe(403);
  });
});

describe('isolation and permission bypass', () => {
  let itemId: string;
  let poId: string;
  let supplierId: string;
  let expenseId: string;
  let readingId: string;

  beforeAll(async () => {
    const i = await item(owner);
    itemId = i.id;
    expectStatus(await opening(owner, i.id, '5', '10'), 201);
    supplierId = expectStatus(
      await owner
        .auth(api().post(`${V1}/suppliers`))
        .send({ code: 'ISO', name: 'Isolation supplier' }),
      201,
    ).id;
    poId = expectStatus(
      await owner.auth(api().post(`${V1}/purchase-orders`)).send({
        supplierId,
        branchId: A.branch.id,
        lines: [{ itemId, quantity: '1', unitCost: '10' }],
      }),
      201,
    ).id;
    expenseId = expectStatus(
      await owner.auth(api().post(`${V1}/expenses`)).send({
        category: 'WATER',
        description: 'Water bill',
        amount: '20000',
        expenseDate: '2026-11-01',
        branchId: A.branch.id,
      }),
      201,
    ).id;
    readingId = expectStatus(
      await owner.auth(api().post(`${V1}/utility-readings`)).send({
        branchId: A.branch.id,
        type: 'WATER',
        readingDate: '2025-06-01',
        meterValue: '10',
      }),
      201,
    ).id;
  });

  it('hides another workspace records behind 404', async () => {
    for (const path of [
      `/inventory/items/${itemId}`,
      `/suppliers/${supplierId}`,
      `/purchase-orders/${poId}`,
      `/expenses/${expenseId}`,
    ]) {
      expect((await ownerB.auth(api().get(`${V1}${path}`))).status, path).toBe(404);
    }
    expect((await ownerB.auth(api().delete(`${V1}/utility-readings/${readingId}`))).status).toBe(
      404,
    );
    expect((await ownerB.auth(api().delete(`${V1}/inventory/items/${itemId}`))).status).toBe(404);
    expect(
      (await ownerB.auth(api().post(`${V1}/purchase-orders/${poId}/approve`)).send({ version: 1 }))
        .status,
    ).toBe(404);
    const foreignOpening = await ownerB
      .auth(api().post(`${V1}/inventory/opening`))
      .send({ branchId: B.branch.id, itemId, quantity: '1', unitCost: '1' });
    expect(foreignOpening.status).toBe(404);
    const foreignBranch = await ownerB
      .auth(api().post(`${V1}/inventory/opening`))
      .send({ branchId: A.branch.id, itemId, quantity: '1', unitCost: '1' });
    expect(foreignBranch.status).toBe(404);
    const foreignSupplier = await ownerB.auth(api().post(`${V1}/purchase-orders`)).send({
      supplierId,
      branchId: B.branch.id,
      lines: [{ itemId, quantity: '1', unitCost: '1' }],
    });
    expect([400, 404]).toContain(foreignSupplier.status);
    const stock = expectStatus(await ownerB.auth(api().get(`${V1}/inventory/stock`)), 200);
    expect(stock.data.some((l: any) => l.item.id === itemId)).toBe(false);
    const readings = expectStatus(await ownerB.auth(api().get(`${V1}/utility-readings`)), 200);
    expect(readings.data.some((r: any) => r.id === readingId)).toBe(false);
  });

  it('refuses roles without the permission', async () => {
    expect((await receptionist.auth(api().get(`${V1}/inventory/stock`))).status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/purchase-orders`))).status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/expenses`))).status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/suppliers`))).status).toBe(403);
    expect(
      (
        await receptionist
          .auth(api().post(`${V1}/inventory/consumption`))
          .send({ branchId: A.branch.id, reason: 'Wash', items: [{ itemId, quantity: '1' }] })
      ).status,
    ).toBe(403);
    expect(
      (
        await supervisor
          .auth(api().post(`${V1}/purchase-orders/${poId}/approve`))
          .send({ version: 1 })
      ).status,
    ).toBe(403);
    expect(
      (
        await supervisor
          .auth(api().post(`${V1}/expenses/${expenseId}/approve`))
          .send({ version: 1 })
      ).status,
    ).toBe(403);
  });

  it('confines a branch-restricted manager to their branch', async () => {
    expect((await manager2.auth(api().get(`${V1}/purchase-orders/${poId}`))).status).toBe(404);
    const stock = expectStatus(
      await manager2.auth(api().get(`${V1}/inventory/stock`)).query({ branchId: A.branch.id }),
      200,
    );
    expect(stock.data).toHaveLength(0);
    const transfer = await manager2.auth(api().post(`${V1}/inventory/transfers`)).send({
      fromBranchId: A.branch.id,
      toBranchId: branch2,
      items: [{ itemId, quantity: '1' }],
    });
    expect(transfer.status).toBe(404);
    const consume = await manager2
      .auth(api().post(`${V1}/inventory/consumption`))
      .send({ branchId: A.branch.id, reason: 'Wash', items: [{ itemId, quantity: '1' }] });
    expect(consume.status).toBe(404);
    expect((await manager2.auth(api().delete(`${V1}/utility-readings/${readingId}`))).status).toBe(
      404,
    );
    expect((await level(itemId))!.quantity.toFixed(3)).toBe('5.000');
  });
});
