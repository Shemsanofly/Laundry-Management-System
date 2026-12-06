/**
 * Phase 3 production: machines, maintenance, batches, the board, forecast and statistics, and
 * quality control, with cross-tenant isolation and permission bypass attempts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import { REMINDER_TYPE, sendMaintenanceReminders } from '../src/jobs/maintenance-reminders.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { advance, createOrder, expectStatus, seedOps, type OpsFixture } from './ops-fixtures.js';

const V1 = '/api/v1';
const TZ = 'Africa/Dar_es_Salaam';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

let A: Awaited<ReturnType<typeof createTenant>>;
let B: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let ownerB: Session;
let supervisor: Session;
let operator: Session;
let qc: Session;
let inspectorOnly: Session;
let driver: Session;
let branch2Supervisor: Session;
let f: OpsFixture;
let branch2: string;
let operatorEmp: string;
let inactiveEmp: string;
let branch2Emp: string;
let washer: any;
let washer2: any;
let dryer: any;
let ironer: any;
let detergent: string;

async function employee(
  number: string,
  branchId: string,
  status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE',
) {
  const e = await prisma.employee.create({
    data: {
      tenantId: A.tenant.id,
      employeeNumber: number,
      name: `Operator ${number}`,
      branchId,
      status,
    },
  });
  return e.id;
}

async function machine(body: Record<string, unknown>) {
  return expectStatus(await owner.auth(api().post(`${V1}/machines`)).send(body), 201);
}

/** A received order moved to COUNTED_SORTED: 20 sheets (0.6 kg each) and 10 towels. */
async function sortedOrder(branchId = A.branch.id) {
  const o = await createOrder(owner, f, branchId, {
    sheets: 20,
    towels: 10,
    initialStatus: 'RECEIVED',
  });
  return advance(owner, o.id, ['COUNTED_SORTED']);
}

async function orderStatus(id: string) {
  return (await prisma.laundryOrder.findUniqueOrThrow({ where: { id } })).status;
}

beforeAll(async () => {
  A = await createTenant('prod');
  B = await createTenant('prodb');
  owner = await login(A.slug, A.email);
  ownerB = await login(B.slug, B.email);
  branch2 = (
    await prisma.branch.create({ data: { tenantId: A.tenant.id, code: 'BR2', name: 'Second' } })
  ).id;
  await prisma.branch.update({ where: { id: A.branch.id }, data: { dailyTargetKg: '100' } });

  const users = {
    supervisor: await createUser(A.tenant.id, 'production_supervisor'),
    operator: await createUser(A.tenant.id, 'laundry_operator'),
    qc: await createUser(A.tenant.id, 'qc_officer'),
    driver: await createUser(A.tenant.id, 'driver'),
    b2: await createUser(A.tenant.id, 'production_supervisor', { branchIds: [branch2] }),
  };
  supervisor = await login(A.slug, users.supervisor.email);
  operator = await login(A.slug, users.operator.email);
  qc = await login(A.slug, users.qc.email);
  driver = await login(A.slug, users.driver.email);
  branch2Supervisor = await login(A.slug, users.b2.email);

  const role = expectStatus(
    await owner
      .auth(api().post(`${V1}/roles`))
      .send({ name: 'Inspector', permissions: ['quality.view', 'quality.create', 'orders.view'] }),
    201,
  );
  const insp = await createUser(A.tenant.id, { roleId: role.id });
  inspectorOnly = await login(A.slug, insp.email);

  f = await seedOps(owner);
  operatorEmp = await employee('E-1', A.branch.id);
  inactiveEmp = await employee('E-2', A.branch.id, 'INACTIVE');
  branch2Emp = await employee('E-3', branch2);

  washer = await machine({
    branchId: A.branch.id,
    code: 'W1',
    name: 'Washer extractor 1',
    type: 'WASHER',
    capacityKg: '50',
    cycleMinutes: 45,
    maintenanceIntervalDays: 30,
  });
  washer2 = await machine({
    branchId: branch2,
    code: 'W2',
    name: 'Washer two',
    type: 'WASHER',
    capacityKg: '30',
    cycleMinutes: 60,
  });
  dryer = await machine({
    branchId: A.branch.id,
    code: 'D1',
    name: 'Tumble dryer 1',
    type: 'DRYER',
    capacityKg: '50',
    cycleMinutes: 40,
  });
  ironer = await machine({
    branchId: A.branch.id,
    code: 'I1',
    name: 'Flatwork ironer',
    type: 'IRONER',
    cycleMinutes: 30,
  });

  const item = expectStatus(
    await owner
      .auth(api().post(`${V1}/inventory/items`))
      .send({ sku: 'DET-1', name: 'Detergent', category: 'DETERGENT', unit: 'KG' }),
    201,
  );
  detergent = item.id;
  expectStatus(
    await owner
      .auth(api().post(`${V1}/inventory/opening`))
      .send({ branchId: A.branch.id, itemId: detergent, quantity: '10', unitCost: '3000' }),
    201,
  );
});

describe('machines', () => {
  it('registers machines, refuses duplicate codes and hides retired machines', async () => {
    const dup = await owner
      .auth(api().post(`${V1}/machines`))
      .send({ branchId: A.branch.id, code: 'w1', name: 'Another', type: 'WASHER' });
    expect(dup.status).toBe(409);

    const bad = await owner
      .auth(api().post(`${V1}/machines`))
      .send({ branchId: A.branch.id, code: 'X1', name: 'Bad', type: 'WASHER', capacityKg: '-3' });
    expect(bad.status).toBe(422);

    const spare = await machine({
      branchId: A.branch.id,
      code: 'SPARE',
      name: 'Spare press',
      type: 'OTHER',
    });
    const retired = expectStatus(
      await owner
        .auth(api().patch(`${V1}/machines/${spare.id}`))
        .send({ version: spare.version, status: 'RETIRED' }),
      200,
    );
    expect(retired.status).toBe('RETIRED');
    const list = expectStatus(await supervisor.auth(api().get(`${V1}/machines`)), 200);
    const codes = list.data.map((m: any) => m.code);
    expect(codes).toEqual(expect.arrayContaining(['W1', 'W2', 'D1', 'I1']));
    expect(codes).not.toContain('SPARE');
    const all = expectStatus(
      await owner.auth(api().get(`${V1}/machines?includeRetired=true`)),
      200,
    );
    expect(all.data.map((m: any) => m.code)).toContain('SPARE');

    // A machine with no history can be deleted.
    expect((await owner.auth(api().delete(`${V1}/machines/${spare.id}`))).status).toBe(204);
  });

  it('refuses machine changes to roles without the permission', async () => {
    const res = await operator
      .auth(api().post(`${V1}/machines`))
      .send({ branchId: A.branch.id, code: 'OP1', name: 'Sneaky', type: 'WASHER' });
    expect(res.status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/machines`))).status).toBe(403);
    expect(
      (
        await operator
          .auth(api().patch(`${V1}/machines/${washer.id}`))
          .send({ version: 1, name: 'Renamed' })
      ).status,
    ).toBe(403);
  });
});

describe('forecast', () => {
  it('estimates the washing load against rated washer capacity', async () => {
    const tomorrow = formatDateOnly(addDays(parseDateOnly(localDate(new Date(), TZ)), 1));
    expectStatus(
      await owner.auth(api().post(`${V1}/orders`)).send({
        customerId: f.customerId,
        branchId: A.branch.id,
        locationId: f.locationId,
        initialStatus: 'SCHEDULED_COLLECTION',
        collectionDate: `${tomorrow}T09:00:00+03:00`,
        items: [{ serviceId: f.serviceId, linenCategoryId: f.sheetId, qtyExpected: 50 }],
      }),
      201,
    );
    const res = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/forecast?branchId=${A.branch.id}&days=3`)),
      200,
    );
    expect(res.estimated).toBe(true);
    expect(res.days).toHaveLength(3);
    const day = res.days.find((d: any) => d.date === tomorrow);
    expect(day.collectionOrders).toBe(1);
    expect(day.collectionKg).toBe('30.00'); // 50 sheets × 0.6 kg
    // One 50 kg washer, 45-minute cycles: floor(600 / 45) = 13 loads a day.
    expect(day.washerCapacityKg).toBe('650.00');
    expect(day.loadPercent).toBeCloseTo((30 / 650) * 100, 1);
  });
});

describe('batches', () => {
  let o1: any;
  let o2: any;
  let o3: any;
  let wash: any;

  it('plans a wash batch and validates machine, operator, orders and capacity', async () => {
    o1 = await sortedOrder();
    o2 = await sortedOrder();
    o3 = await sortedOrder();
    const received = await createOrder(owner, f, A.branch.id, { initialStatus: 'RECEIVED' });
    const other = await sortedOrder(branch2);

    const board = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/board?branchId=${A.branch.id}`)),
      200,
    );
    const queued = board.queues.wash.find((q: any) => q.id === o1.id);
    expect(queued.estimatedKg).toBe('12.00'); // 20 × 0.6 kg; towels have no standard weight
    expect(queued.pieces).toBe(30);

    const base = {
      branchId: A.branch.id,
      stage: 'WASH',
      machineId: washer.id,
      operatorId: operatorEmp,
    };
    const post = (body: Record<string, unknown>, s = supervisor) =>
      s.auth(api().post(`${V1}/batches`)).send({ ...base, ...body });

    expect((await post({ machineId: dryer.id, orders: [{ orderId: o1.id }] })).status).toBe(400);
    expect((await post({ machineId: washer2.id, orders: [{ orderId: o1.id }] })).status).toBe(400);
    expect((await post({ operatorId: inactiveEmp, orders: [{ orderId: o1.id }] })).status).toBe(
      400,
    );
    expect((await post({ operatorId: branch2Emp, orders: [{ orderId: o1.id }] })).status).toBe(400);
    expect((await post({ orders: [{ orderId: other.id }] })).status).toBe(400);
    const notReady = await post({ orders: [{ orderId: received.id }] });
    expect(notReady.status).toBe(409);
    expect(notReady.body.error.code).toBe('ORDER_NOT_READY');
    const over = await post({ weightKg: '60', orders: [{ orderId: o1.id }] });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OVER_CAPACITY');
    expect((await post({ orders: [{ orderId: o1.id }] }, driver)).status).toBe(403);

    wash = expectStatus(
      await post({ programme: 'Hot 60', orders: [{ orderId: o1.id }, { orderId: o2.id }] }),
      201,
    );
    expect(wash.batchNumber).toMatch(/^BAT-\d{4}-\d{6}$/);
    expect(wash.status).toBe('PLANNED');
    expect(wash.orders).toHaveLength(2);
    expect(wash.operator.id).toBe(operatorEmp);

    const twice = await post({ orders: [{ orderId: o1.id }] });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('ORDER_ON_BATCH');

    const after = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/board?branchId=${A.branch.id}`)),
      200,
    );
    expect(after.queues.wash.map((q: any) => q.id)).not.toContain(o1.id);
    expect(after.queues.wash.map((q: any) => q.id)).toContain(o3.id);
  });

  it('starts a batch: needs a weight, moves orders to WASHING and makes the machine busy', async () => {
    const noWeight = await operator
      .auth(api().post(`${V1}/batches/${wash.id}/start`))
      .send({ version: wash.version });
    expect(noWeight.status).toBe(400);
    const stale = await operator
      .auth(api().post(`${V1}/batches/${wash.id}/start`))
      .send({ version: wash.version + 5, weightKg: '40' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    wash = expectStatus(
      await operator
        .auth(api().post(`${V1}/batches/${wash.id}/start`))
        .send({ version: wash.version, weightKg: '40' }),
      200,
    );
    expect(wash.status).toBe('RUNNING');
    expect(wash.expectedMinutes).toBe(45);
    expect(wash.loadFactor).toBe('0.80');
    expect(wash.orders.map((o: any) => o.status)).toEqual(['WASHING', 'WASHING']);

    const m = expectStatus(await owner.auth(api().get(`${V1}/machines/${washer.id}`)), 200);
    expect(m.isAvailable).toBe(false);
    expect(m.currentBatch.id).toBe(wash.id);

    const second = expectStatus(
      await supervisor.auth(api().post(`${V1}/batches`)).send({
        branchId: A.branch.id,
        stage: 'WASH',
        machineId: washer.id,
        weightKg: '10',
        orders: [{ orderId: o3.id }],
      }),
      201,
    );
    const busy = await supervisor
      .auth(api().post(`${V1}/batches/${second.id}/start`))
      .send({ version: second.version });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('MACHINE_BUSY');
    expectStatus(
      await supervisor
        .auth(api().post(`${V1}/batches/${second.id}/cancel`))
        .send({ version: second.version, reason: 'Merged' }),
      200,
    );

    // Not ready to dry while still in the washer.
    const board = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/board?branchId=${A.branch.id}`)),
      200,
    );
    expect(board.queues.dry.map((q: any) => q.id)).not.toContain(o1.id);
    expect(board.batches.map((b: any) => b.id)).toContain(wash.id);
  });

  it('records chemicals at average cost and refuses more than is in stock', async () => {
    const short = await operator
      .auth(api().post(`${V1}/batches/${wash.id}/consumption`))
      .send({ items: [{ itemId: detergent, quantity: '11' }] });
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('INSUFFICIENT_STOCK');

    const done = expectStatus(
      await operator.auth(api().post(`${V1}/batches/${wash.id}/consumption`)).send({
        items: [
          { itemId: detergent, quantity: '1.5' },
          { itemId: detergent, quantity: '0.5' },
        ],
      }),
      200,
    );
    expect(done.consumption).toHaveLength(1);
    expect(done.consumption[0].quantity).toBe('2.000');
    expect(done.chemicalCost).toBe('6000.00');
    const lvl = await prisma.stockLevel.findFirstOrThrow({
      where: { itemId: detergent, branchId: A.branch.id },
    });
    expect(lvl.quantity.toFixed(3)).toBe('8.000');
  });

  it('flags running batches past their cycle plus grace as delayed', async () => {
    await prisma.productionBatch.update({
      where: { id: wash.id },
      data: { startedAt: new Date(Date.now() - 2 * 3_600_000) },
    });
    const delayed = expectStatus(
      await supervisor.auth(api().get(`${V1}/batches?delayedOnly=true`)),
      200,
    );
    expect(delayed.data.map((b: any) => b.id)).toEqual([wash.id]);
    expect(delayed.data[0].isDelayed).toBe(true);
  });

  it('completes a batch, adds run hours to the machine and feeds the dry queue and statistics', async () => {
    const before = await prisma.machine.findUniqueOrThrow({ where: { id: washer.id } });
    wash = expectStatus(
      await operator
        .auth(api().post(`${V1}/batches/${wash.id}/complete`))
        .send({ version: wash.version, energyKwh: '12.5', waterLitres: '480' }),
      200,
    );
    expect(wash.status).toBe('COMPLETED');
    expect(wash.energyKwh).toBe('12.50');
    expect(wash.durationMinutes).toBeGreaterThanOrEqual(119);
    const afterM = await prisma.machine.findUniqueOrThrow({ where: { id: washer.id } });
    expect(Number(afterM.operatingHours) - Number(before.operatingHours)).toBeCloseTo(2, 1);

    const board = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/board?branchId=${A.branch.id}`)),
      200,
    );
    expect(board.queues.dry.map((q: any) => q.id)).toEqual(expect.arrayContaining([o1.id, o2.id]));
    expect(board.today.kgWashed).toBe('40.00');
    expect(board.today.targetKg).toBe('100.00');
    expect(board.today.targetPercent).toBe(40);

    const stats = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/stats?branchId=${A.branch.id}`)),
      200,
    );
    expect(stats.totals.kgWashed).toBe('40.00');
    expect(stats.totals.washBatches).toBe(1);
    expect(stats.totals.delayedBatches).toBe(1);
    const w = stats.machines.find((m: any) => m.id === washer.id);
    expect(w.batches).toBe(1);
    expect(w.averageLoadFactor).toBe(0.8);
    expect(stats.operators[0]).toMatchObject({ id: operatorEmp, batches: 1, kg: '40.00' });

    // Chemicals may still be recorded shortly after completion; cancelling is no longer possible.
    expectStatus(
      await operator
        .auth(api().post(`${V1}/batches/${wash.id}/consumption`))
        .send({ items: [{ itemId: detergent, quantity: '0.5' }] }),
      200,
    );
    const cancel = await supervisor
      .auth(api().post(`${V1}/batches/${wash.id}/cancel`))
      .send({ version: wash.version, reason: 'Oops' });
    expect(cancel.status).toBe(409);
  });

  it('runs the dry and iron stages and lets only approvers cancel a running batch', async () => {
    const dry = expectStatus(
      await supervisor.auth(api().post(`${V1}/batches`)).send({
        branchId: A.branch.id,
        stage: 'DRY',
        machineId: dryer.id,
        weightKg: '38',
        orders: [{ orderId: o1.id }, { orderId: o2.id }],
      }),
      201,
    );
    const runningDry = expectStatus(
      await operator
        .auth(api().post(`${V1}/batches/${dry.id}/start`))
        .send({ version: dry.version }),
      200,
    );
    expect(await orderStatus(o1.id)).toBe('DRYING');

    const denied = await operator
      .auth(api().post(`${V1}/batches/${dry.id}/cancel`))
      .send({ version: runningDry.version, reason: 'Wrong load' });
    expect(denied.status).toBe(403);
    expectStatus(
      await operator
        .auth(api().post(`${V1}/batches/${dry.id}/complete`))
        .send({ version: runningDry.version }),
      200,
    );

    const iron = expectStatus(
      await supervisor.auth(api().post(`${V1}/batches`)).send({
        branchId: A.branch.id,
        stage: 'IRON',
        machineId: ironer.id,
        weightKg: '20',
        orders: [{ orderId: o1.id }],
      }),
      201,
    );
    const runningIron = expectStatus(
      await operator
        .auth(api().post(`${V1}/batches/${iron.id}/start`))
        .send({ version: iron.version }),
      200,
    );
    expect(await orderStatus(o1.id)).toBe('IRONING');
    const cancelled = expectStatus(
      await supervisor
        .auth(api().post(`${V1}/batches/${iron.id}/cancel`))
        .send({ version: runningIron.version, reason: 'Ironer jammed' }),
      200,
    );
    expect(cancelled.status).toBe('CANCELLED');
    const late = await operator
      .auth(api().post(`${V1}/batches/${iron.id}/consumption`))
      .send({ items: [{ itemId: detergent, quantity: '0.1' }] });
    expect(late.status).toBe(409);
  });
});

describe('maintenance', () => {
  it('lets operators report a breakdown, which takes the machine out of service', async () => {
    const r = expectStatus(
      await operator
        .auth(api().post(`${V1}/maintenance`))
        .send({ machineId: dryer.id, type: 'BREAKDOWN', title: 'Drum bearing noise' }),
      201,
    );
    expect(r.status).toBe('OPEN');
    expect(r.machine.status).toBe('BROKEN_DOWN');

    const alert = await prisma.notification.findFirst({
      where: {
        tenantId: A.tenant.id,
        userId: A.owner.id,
        link: `/production/machines/${dryer.id}`,
      },
    });
    expect(alert?.severity).toBe('critical');

    const sched = await operator
      .auth(api().post(`${V1}/maintenance`))
      .send({ machineId: dryer.id, type: 'SCHEDULED', title: 'Monthly service' });
    expect(sched.status).toBe(403);

    // A broken machine cannot run batches.
    const o = await sortedOrder();
    await advance(owner, o.id, ['WASHING']);
    const b = expectStatus(
      await supervisor.auth(api().post(`${V1}/batches`)).send({
        branchId: A.branch.id,
        stage: 'DRY',
        orders: [{ orderId: o.id }],
      }),
      201,
    );
    const assign = await supervisor
      .auth(api().patch(`${V1}/batches/${b.id}`))
      .send({ version: b.version, machineId: dryer.id });
    expect(assign.status).toBe(409);
    expect(assign.body.error.code).toBe('MACHINE_UNAVAILABLE');

    // Completing the repair with a cost restores the machine and raises a pending expense.
    const started = expectStatus(
      await supervisor
        .auth(api().post(`${V1}/maintenance/${r.id}/start`))
        .send({ version: r.version }),
      200,
    );
    expect(started.status).toBe('IN_PROGRESS');
    const done = expectStatus(
      await supervisor.auth(api().post(`${V1}/maintenance/${r.id}/complete`)).send({
        version: started.version,
        resolution: 'Replaced the drum bearing',
        performedBy: 'Fundi Electrical Ltd',
        cost: '150000',
      }),
      200,
    );
    expect(done.status).toBe('COMPLETED');
    expect(done.machine.status).toBe('OPERATIONAL');
    expect(done.downtimeMinutes).toBeGreaterThanOrEqual(0);
    expect(done.expense.status).toBe('PENDING');
    const expense = await prisma.expense.findFirstOrThrow({ where: { maintenanceId: r.id } });
    expect(expense.amount.toFixed(2)).toBe('150000.00');
    expect(expense.category).toBe('MAINTENANCE');
    expect(expense.machineId).toBe(dryer.id);
  });

  it('schedules service work, refuses it while a batch runs and sets the next due date', async () => {
    const o = await sortedOrder();
    const b = expectStatus(
      await supervisor.auth(api().post(`${V1}/batches`)).send({
        branchId: A.branch.id,
        stage: 'WASH',
        machineId: washer.id,
        weightKg: '12',
        orders: [{ orderId: o.id }],
      }),
      201,
    );
    const running = expectStatus(
      await supervisor.auth(api().post(`${V1}/batches/${b.id}/start`)).send({ version: b.version }),
      200,
    );
    const m = expectStatus(
      await supervisor
        .auth(api().post(`${V1}/maintenance`))
        .send({ machineId: washer.id, type: 'SCHEDULED', title: 'Monthly service' }),
      201,
    );
    expect(m.runningBatch.id).toBe(b.id);
    const busy = await supervisor
      .auth(api().post(`${V1}/maintenance/${m.id}/start`))
      .send({ version: m.version });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('MACHINE_BUSY');
    expectStatus(
      await supervisor
        .auth(api().post(`${V1}/batches/${b.id}/complete`))
        .send({ version: running.version }),
      200,
    );

    const started = expectStatus(
      await supervisor
        .auth(api().post(`${V1}/maintenance/${m.id}/start`))
        .send({ version: m.version }),
      200,
    );
    expect(started.machine.status).toBe('UNDER_MAINTENANCE');
    const done = expectStatus(
      await supervisor
        .auth(api().post(`${V1}/maintenance/${m.id}/complete`))
        .send({ version: started.version, resolution: 'Serviced and greased' }),
      200,
    );
    expect(done.expense).toBeNull();
    const today = localDate(new Date(), TZ);
    const machineNow = expectStatus(
      await owner.auth(api().get(`${V1}/machines/${washer.id}`)),
      200,
    );
    expect(machineNow.nextMaintenanceDue).toBe(formatDateOnly(addDays(parseDateOnly(today), 30)));
    expect(machineNow.status).toBe('OPERATIONAL');
  });

  it('lists due maintenance and sends one reminder per due date', async () => {
    const today = localDate(new Date(), TZ);
    const yesterday = formatDateOnly(addDays(parseDateOnly(today), -1));
    expectStatus(
      await owner.auth(api().patch(`${V1}/machines/${ironer.id}`)).send({
        version: (await prisma.machine.findUniqueOrThrow({ where: { id: ironer.id } })).version,
        nextMaintenanceDue: yesterday,
      }),
      200,
    );
    const due = expectStatus(await supervisor.auth(api().get(`${V1}/maintenance/due?days=7`)), 200);
    const row = due.data.find((d: any) => d.machine.id === ironer.id);
    expect(row.isOverdue).toBe(true);
    expect(row.daysUntilDue).toBe(-1);

    await sendMaintenanceReminders();
    await sendMaintenanceReminders();
    const reminders = await prisma.notification.findMany({
      where: {
        tenantId: A.tenant.id,
        userId: A.owner.id,
        type: REMINDER_TYPE,
        link: `/production/machines/${ironer.id}`,
      },
    });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.title).toContain('overdue');
  });
});

describe('quality control', () => {
  let order: any;

  async function atQc() {
    const o = await createOrder(owner, f, A.branch.id, {
      sheets: 20,
      towels: 10,
      initialStatus: 'RECEIVED',
    });
    return advance(owner, o.id, ['COUNTED_SORTED', 'WASHING', 'DRYING', 'QUALITY_CONTROL']);
  }

  const checklist = (failed: string[] = []) =>
    ['CLEANLINESS', 'STAINS', 'ODOUR', 'DAMAGE', 'FOLDING', 'COUNT'].map((key) => ({
      key,
      passed: !failed.includes(key),
    }));

  it('sends failed inspections to rewash and records damaged pieces as discrepancies', async () => {
    order = await atQc();
    const sheetItem = order.items.find((i: any) => i.linenCategory.id === f.sheetId);

    const vague = await qc
      .auth(api().post(`${V1}/inspections`))
      .send({ orderId: order.id, result: 'FAILED', checklist: checklist(['STAINS']) });
    expect(vague.status).toBe(422);
    const tooMany = await qc.auth(api().post(`${V1}/inspections`)).send({
      orderId: order.id,
      result: 'FAILED',
      checklist: checklist(['DAMAGE']),
      damagedPieces: 2,
      defects: [{ itemId: sheetItem.id, type: 'DAMAGED', quantity: 21 }],
    });
    expect(tooMany.status).toBe(400);

    const res = expectStatus(
      await qc.auth(api().post(`${V1}/inspections`)).send({
        orderId: order.id,
        result: 'FAILED',
        checklist: checklist(['STAINS', 'DAMAGE']),
        piecesInspected: 29,
        stainedPieces: 3,
        damagedPieces: 2,
        rewashPieces: 3,
        defects: [{ itemId: sheetItem.id, type: 'DAMAGED', quantity: 2 }],
      }),
      201,
    );
    expect(res.result).toBe('FAILED');
    expect(res.countMatches).toBe(false);
    expect(res.order.status).toBe('REWASH_REQUIRED');
    const d = await prisma.discrepancy.findMany({ where: { orderId: order.id } });
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ type: 'DAMAGED', quantity: 2, orderItemId: sheetItem.id });

    const board = expectStatus(
      await supervisor.auth(api().get(`${V1}/production/board?branchId=${A.branch.id}`)),
      200,
    );
    expect(board.queues.wash.find((q: any) => q.id === order.id)?.status).toBe('REWASH_REQUIRED');

    const notQc = await qc
      .auth(api().post(`${V1}/inspections`))
      .send({ orderId: order.id, result: 'PASSED', checklist: checklist() });
    expect(notQc.status).toBe(409);
    expect(notQc.body.error.code).toBe('ORDER_NOT_IN_QC');
  });

  it('holds passes by inspectors without approval rights until an approver releases them', async () => {
    const o = await atQc();
    const pass = expectStatus(
      await inspectorOnly
        .auth(api().post(`${V1}/inspections`))
        .send({ orderId: o.id, result: 'PASSED', checklist: checklist(), piecesInspected: 30 }),
      201,
    );
    expect(pass.awaitingApproval).toBe(true);
    expect(pass.countMatches).toBe(true);
    expect(pass.order.status).toBe('QUALITY_CONTROL');
    const note = await prisma.notification.findFirst({
      where: { tenantId: A.tenant.id, userId: A.owner.id, type: 'quality.approval_required' },
    });
    expect(note?.link).toBe(`/production/quality/${pass.id}`);

    const again = await inspectorOnly
      .auth(api().post(`${V1}/inspections`))
      .send({ orderId: o.id, result: 'PASSED', checklist: checklist() });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INSPECTION_PENDING');

    expect(
      (await inspectorOnly.auth(api().post(`${V1}/inspections/${pass.id}/approve`))).status,
    ).toBe(403);
    expect((await operator.auth(api().post(`${V1}/inspections/${pass.id}/approve`))).status).toBe(
      403,
    );
    const pending = expectStatus(
      await qc.auth(api().get(`${V1}/inspections?awaitingApproval=true`)),
      200,
    );
    expect(pending.data.map((i: any) => i.id)).toContain(pass.id);

    const approved = expectStatus(
      await qc.auth(api().post(`${V1}/inspections/${pass.id}/approve`)),
      200,
    );
    expect(approved.awaitingApproval).toBe(false);
    expect(approved.order.status).toBe('PACKING');
    expect((await qc.auth(api().post(`${V1}/inspections/${pass.id}/approve`))).status).toBe(409);
  });

  it('releases passes by approvers straight to packing', async () => {
    const o = await atQc();
    const pass = expectStatus(
      await qc
        .auth(api().post(`${V1}/inspections`))
        .send({ orderId: o.id, result: 'PASSED', checklist: checklist() }),
      201,
    );
    expect(pass.awaitingApproval).toBe(false);
    expect(pass.approvedBy).not.toBeNull();
    expect(pass.order.status).toBe('PACKING');
    expect(
      (
        await operator
          .auth(api().post(`${V1}/inspections`))
          .send({ orderId: o.id, result: 'PASSED', checklist: checklist() })
      ).status,
    ).toBe(403);
  });

  it('accepts image evidence and rejects other files', async () => {
    const list = expectStatus(
      await qc.auth(api().get(`${V1}/inspections?orderId=${order.id}`)),
      200,
    );
    const id = list.data[0].id;
    const withPhoto = expectStatus(
      await qc.auth(api().post(`${V1}/inspections/${id}/photos`)).attach('file', PNG, 'stain.png'),
      201,
    );
    expect(withPhoto.photos).toHaveLength(1);
    expect(withPhoto.photos[0].url).toMatch(/^\/api\/v1\/files\/.+\/content\?exp=\d+&sig=/);
    const text = await qc
      .auth(api().post(`${V1}/inspections/${id}/photos`))
      .attach('file', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
    expect(text.status).toBe(415);
  });
});

describe('isolation and branch scope', () => {
  it('hides another tenant’s production records', async () => {
    const batch = await prisma.productionBatch.findFirstOrThrow({
      where: { tenantId: A.tenant.id },
    });
    const maint = await prisma.maintenanceRecord.findFirstOrThrow({
      where: { tenantId: A.tenant.id },
    });
    const insp = await prisma.qualityInspection.findFirstOrThrow({
      where: { tenantId: A.tenant.id },
    });
    for (const path of [
      `/batches/${batch.id}`,
      `/machines/${washer.id}`,
      `/maintenance/${maint.id}`,
      `/inspections/${insp.id}`,
    ]) {
      expect((await ownerB.auth(api().get(`${V1}${path}`))).status).toBe(404);
    }
    expect((await ownerB.auth(api().post(`${V1}/inspections/${insp.id}/approve`))).status).toBe(
      404,
    );
    expect(
      (
        await ownerB
          .auth(api().post(`${V1}/batches/${batch.id}/cancel`))
          .send({ version: batch.version, reason: 'Sabotage' })
      ).status,
    ).toBe(404);
    expect(
      (
        await ownerB
          .auth(api().patch(`${V1}/machines/${washer.id}`))
          .send({ version: 1, name: 'Hijacked' })
      ).status,
    ).toBe(404);
    expect(
      (
        await ownerB
          .auth(api().post(`${V1}/maintenance`))
          .send({ machineId: washer.id, type: 'BREAKDOWN', title: 'Fake fault' })
      ).status,
    ).toBe(404);
    expect(
      (
        await ownerB.auth(api().post(`${V1}/inspections`)).send({
          orderId: insp.orderId,
          result: 'PASSED',
          checklist: ['CLEANLINESS', 'STAINS', 'ODOUR', 'DAMAGE', 'FOLDING', 'COUNT'].map(
            (key) => ({ key, passed: true }),
          ),
        })
      ).status,
    ).toBe(404);

    // Using another tenant's ids in a batch of one's own fails validation.
    const bBranch = B.branch.id;
    const res = await ownerB.auth(api().post(`${V1}/batches`)).send({
      branchId: bBranch,
      stage: 'WASH',
      machineId: washer.id,
      orders: [{ orderId: insp.orderId }],
    });
    expect(res.status).toBe(400);
    const list = expectStatus(await ownerB.auth(api().get(`${V1}/batches`)), 200);
    expect(list.data).toHaveLength(0);
    const machines = expectStatus(await ownerB.auth(api().get(`${V1}/machines`)), 200);
    expect(machines.data).toHaveLength(0);
  });

  it('keeps branch-restricted staff to their own branches', async () => {
    const batch = await prisma.productionBatch.findFirstOrThrow({
      where: { tenantId: A.tenant.id, branchId: A.branch.id },
    });
    expect((await branch2Supervisor.auth(api().get(`${V1}/batches/${batch.id}`))).status).toBe(404);
    const list = expectStatus(await branch2Supervisor.auth(api().get(`${V1}/batches`)), 200);
    expect(list.data.every((b: any) => b.branch.id === branch2)).toBe(true);
    expect(
      (await branch2Supervisor.auth(api().get(`${V1}/production/board?branchId=${A.branch.id}`)))
        .status,
    ).toBe(404);
    const board = expectStatus(
      await branch2Supervisor.auth(api().get(`${V1}/production/board`)),
      200,
    );
    expect(board.machines.map((m: any) => m.id)).toEqual([washer2.id]);
    expect((await branch2Supervisor.auth(api().get(`${V1}/machines/${washer.id}`))).status).toBe(
      404,
    );
    const insp = await prisma.qualityInspection.findFirstOrThrow({
      where: { tenantId: A.tenant.id },
    });
    expect((await branch2Supervisor.auth(api().get(`${V1}/inspections/${insp.id}`))).status).toBe(
      404,
    );
    const create = await branch2Supervisor.auth(api().post(`${V1}/batches`)).send({
      branchId: A.branch.id,
      stage: 'WASH',
      orders: [{ orderId: insp.orderId }],
    });
    expect(create.status).toBe(404);
  });

  it('refuses production endpoints to roles without production rights', async () => {
    expect((await driver.auth(api().get(`${V1}/production/board`))).status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/batches`))).status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/inspections`))).status).toBe(403);
    expect((await operator.auth(api().get(`${V1}/inspections`))).status).toBe(403);
    expect((await driver.auth(api().get(`${V1}/production/stats`))).status).toBe(403);
  });
});
