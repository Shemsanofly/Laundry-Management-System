/**
 * Phase 3 exit criterion: batch costing and cost per kilogram, with every figure checked by hand.
 *
 * Production records are written directly (the production, inventory and people endpoints have
 * their own tests); stock is consumed through the real stock ledger, and the figures are read
 * through the costing endpoints.
 */
import { featureSet } from '@linenflow/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import { tenantDb } from '../src/lib/tenant-db.js';
import type { AuthContext } from '../src/middleware/authenticate.js';
import { postStockMovement } from '../src/modules/inventory/stock-ledger.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { createOrder, expectStatus, seedOps, type OpsFixture } from './ops-fixtures.js';

const TZ = 'Africa/Dar_es_Salaam';
const HOUR = 3_600_000;

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let f: OpsFixture;
let branch2: { id: string };
let customerB: string;
let batch1: string;
let batch2: string;
let today: string;
let yesterday: string;
let period: string;

function ownerAuth(tenantId: string, userId: string): AuthContext {
  return {
    userId,
    tenantId,
    sessionId: 'test',
    roleId: 'n/a',
    roleKey: 'owner',
    roleIsProtected: true,
    audience: 'STAFF',
    customerId: null,
    features: featureSet({ advancedReports: true }),
    subscriptionAccess: 'active',
    permissions: new Set(),
    branchIds: [],
    allBranches: true,
    db: tenantDb(tenantId),
  };
}

async function batch(data: {
  branchId: string;
  number: string;
  machineId?: string | null;
  weightKg: string;
  energyKwh?: string;
  waterLitres?: string;
  orders: { orderId: string; weightKg?: string }[];
}) {
  const completedAt = new Date(Date.now() - HOUR);
  const b = await prisma.productionBatch.create({
    data: {
      tenantId: t.tenant.id,
      branchId: data.branchId,
      batchNumber: data.number,
      stage: 'WASH',
      status: 'COMPLETED',
      machineId: data.machineId ?? null,
      weightKg: data.weightKg,
      startedAt: new Date(completedAt.getTime() - HOUR),
      completedAt,
      energyKwh: data.energyKwh ?? null,
      waterLitres: data.waterLitres ?? null,
    },
  });
  for (const o of data.orders) {
    await prisma.productionBatchOrder.create({
      data: {
        tenantId: t.tenant.id,
        batchId: b.id,
        orderId: o.orderId,
        weightKg: o.weightKg ?? null,
      },
    });
  }
  return b.id;
}

beforeAll(async () => {
  t = await createTenant('cost');
  owner = await login(t.slug, t.email);
  f = await seedOps(owner);
  today = localDate(new Date(), TZ);
  yesterday = formatDateOnly(addDays(parseDateOnly(today), -1));
  period = `from=${yesterday}&to=${today}`;
  const tenantId = t.tenant.id;
  const auth = ownerAuth(tenantId, t.owner.id);

  await prisma.tenantSettings.update({
    where: { tenantId },
    data: { electricityTariffPerKwh: '400', waterTariffPerM3: '2000' },
  });
  branch2 = await prisma.branch.create({ data: { tenantId, code: 'B2', name: 'Second branch' } });
  customerB = expectStatus(
    await owner
      .auth(api().post('/api/v1/customers'))
      .send({ code: 'HTL2', name: 'Hotel HTL2', type: 'HOTEL' }),
    201,
  ).id;
  const orderA = await createOrder(owner, f, t.branch.id, { sheets: 10, towels: 5 });
  const orderB = await createOrder(
    owner,
    { ...f, customerId: customerB, locationId: undefined! },
    t.branch.id,
    {
      sheets: 20,
      towels: 1,
    },
  );
  const orderA2 = await createOrder(owner, f, branch2.id, { sheets: 10, towels: 1 });

  const washer = await prisma.machine.create({
    data: {
      tenantId,
      branchId: t.branch.id,
      code: 'W1',
      name: 'Washer 1',
      type: 'WASHER',
      capacityKg: '50',
      cycleMinutes: 60,
      powerKw: '10',
      waterLitresPerCycle: '500',
    },
  });
  // Batch 1: no meters, so energy and water are estimated from the washer's ratings.
  batch1 = await batch({
    branchId: t.branch.id,
    number: 'BAT-T-1',
    machineId: washer.id,
    weightKg: '40',
    orders: [
      { orderId: orderA.id, weightKg: '30' },
      { orderId: orderB.id, weightKg: '10' },
    ],
  });
  // Batch 2: read from the machine's own meters.
  batch2 = await batch({
    branchId: t.branch.id,
    number: 'BAT-T-2',
    machineId: washer.id,
    weightKg: '20',
    energyKwh: '6',
    waterLitres: '400',
    orders: [{ orderId: orderB.id }],
  });
  // Batch 3, at the second branch, on a machine with no ratings: nothing to cost.
  await batch({
    branchId: branch2.id,
    number: 'BAT-T-3',
    weightKg: '20',
    orders: [{ orderId: orderA2.id }],
  });

  // 100 kg of detergent at 3,000 TZS/kg; 2 kg used on batch 1.
  const detergent = await prisma.inventoryItem.create({
    data: { tenantId, sku: 'DET', name: 'Detergent', category: 'DETERGENT', unit: 'KG' },
  });
  await auth.db.$transaction((tx) =>
    postStockMovement(tx, auth, {
      itemId: detergent.id,
      branchId: t.branch.id,
      type: 'OPENING',
      quantity: '100',
      unitCost: '3000',
    }),
  );
  await auth.db.$transaction((tx) =>
    postStockMovement(tx, auth, {
      itemId: detergent.id,
      branchId: t.branch.id,
      type: 'CONSUMPTION',
      quantity: '-2',
      batchId: batch1,
    }),
  );

  const expense = (n: string, data: Record<string, unknown>) =>
    prisma.expense.create({
      data: {
        tenantId,
        expenseNumber: n,
        description: n,
        expenseDate: parseDateOnly(today),
        status: 'APPROVED',
        ...data,
      } as never,
    });
  await expense('E-1', { category: 'ELECTRICITY', amount: '50000', branchId: t.branch.id });
  await expense('E-2', { category: 'RENT', amount: '30000', branchId: null });
  await expense('E-3', { category: 'OTHER', amount: '9999', branchId: null, status: 'PENDING' });

  // Water meter: 100.0 m³ before the period, 103.5 m³ at its end.
  for (const [day, value] of [
    [formatDateOnly(addDays(parseDateOnly(yesterday), -1)), '100'],
    [today, '103.5'],
  ] as const) {
    await prisma.utilityReading.create({
      data: {
        tenantId,
        branchId: t.branch.id,
        type: 'WATER',
        readingDate: parseDateOnly(day),
        meterValue: value,
      },
    });
  }

  // One 8-hour shift at 1,500 TZS per hour.
  const employee = await prisma.employee.create({
    data: {
      tenantId,
      employeeNumber: 'E-001',
      name: 'Operator',
      branchId: t.branch.id,
      hourlyCost: '1500',
    },
  });
  const clockOut = new Date(Date.now() - HOUR);
  await prisma.attendanceRecord.create({
    data: {
      tenantId,
      employeeId: employee.id,
      branchId: t.branch.id,
      clockInAt: new Date(clockOut.getTime() - 8 * HOUR),
      clockOutAt: clockOut,
    },
  });

  // Revenue: one TZS invoice for customer A and one USD invoice that is left out.
  for (const [n, currency, subtotal] of [
    ['INV-T-1', 'TZS', '200000'],
    ['INV-T-2', 'USD', '100'],
  ] as const) {
    await prisma.invoice.create({
      data: {
        tenantId,
        branchId: t.branch.id,
        customerId: f.customerId,
        invoiceNumber: n,
        status: 'ISSUED',
        currency,
        issueDate: parseDateOnly(today),
        subtotal,
        total: subtotal,
      },
    });
  }
});

const component = (r: any, key: string) => r.components.find((c: any) => c.key === key);

describe('batch costing', () => {
  it('costs a batch from its consumption and machine ratings, marking estimates', async () => {
    const r = expectStatus(await owner.auth(api().get(`/api/v1/costing/batches/${batch1}`)), 200);
    expect(component(r, 'CHEMICALS')).toMatchObject({
      amount: '6000.00',
      basis: 'MEASURED',
      source: 'STOCK_LEDGER',
    });
    // 10 kW × 1 h × 400 TZS/kWh
    expect(component(r, 'ELECTRICITY')).toMatchObject({
      amount: '4000.00',
      basis: 'ESTIMATED',
      source: 'MACHINE_RATINGS',
      quantity: '10.00',
      unit: 'kWh',
    });
    // 500 L = 0.5 m³ × 2,000 TZS/m³
    expect(component(r, 'WATER')).toMatchObject({
      amount: '1000.00',
      basis: 'ESTIMATED',
      quantity: '0.500',
      unit: 'm3',
    });
    expect(r.totalCost).toBe('11000.00');
    expect(r.costPerKg).toBe('275.00');
    expect(r.byBasis).toEqual({
      measured: '6000.00',
      calculated: '0.00',
      estimated: '5000.00',
      allocated: '0.00',
    });
    expect(r.consumption).toEqual([
      expect.objectContaining({ quantity: '2.000', unitCost: '3000.0000', totalCost: '6000.00' }),
    ]);
    // Weighed shares: 30 kg and 10 kg of the 40 kg load.
    expect(r.orders.map((o: any) => [o.share, o.shareBasis, o.cost])).toEqual([
      ['0.7500', 'WEIGHED', '8250.00'],
      ['0.2500', 'WEIGHED', '2750.00'],
    ]);
  });

  it('uses the batch meters when they were read', async () => {
    const r = expectStatus(await owner.auth(api().get(`/api/v1/costing/batches/${batch2}`)), 200);
    expect(component(r, 'ELECTRICITY')).toMatchObject({
      amount: '2400.00',
      basis: 'CALCULATED',
      source: 'BATCH_METERS',
    });
    expect(component(r, 'WATER')).toMatchObject({ amount: '800.00', basis: 'CALCULATED' });
    expect(component(r, 'CHEMICALS')).toMatchObject({ amount: null, basis: 'MISSING' });
    expect(r.totalCost).toBe('3200.00');
    expect(r.costPerKg).toBe('160.00');
  });

  it('lists the period’s batches with totals', async () => {
    const r = expectStatus(
      await owner.auth(api().get(`/api/v1/costing/batches?${period}&branchId=${t.branch.id}`)),
      200,
    );
    expect(r.data.map((b: any) => b.batch.batchNumber).sort()).toEqual(['BAT-T-1', 'BAT-T-2']);
    expect(r.totals).toEqual({
      batches: 2,
      weightKg: '60.00',
      totalCost: '14200.00',
      costPerKg: '236.67',
      byBasis: {
        measured: '6000.00',
        calculated: '3200.00',
        estimated: '5000.00',
        allocated: '0.00',
      },
    });
  });

  it('exports batch costs as CSV', async () => {
    const res = await owner.auth(api().get(`/api/v1/costing/batches/export?${period}`));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('BAT-T-1');
    expect(res.text.split('\n')[0]).toContain('Cost per kg (TZS)');
  });
});

describe('cost per kilogram', () => {
  it('combines bills, meter readings, attendance and stock for the whole workspace', async () => {
    const r = expectStatus(
      await owner.auth(api().get(`/api/v1/costing/cost-per-kg?${period}`)),
      200,
    );
    expect(r.kgProcessed).toBe('80.00');
    expect(r.washBatches).toBe(3);
    expect(component(r, 'CHEMICALS')).toMatchObject({ amount: '6000.00', basis: 'MEASURED' });
    // The electricity bill wins over batch estimates.
    expect(component(r, 'ELECTRICITY')).toMatchObject({
      amount: '50000.00',
      basis: 'MEASURED',
      source: 'EXPENSES',
    });
    // 3.5 m³ metered × 2,000 TZS/m³
    expect(component(r, 'WATER')).toMatchObject({
      amount: '7000.00',
      basis: 'CALCULATED',
      source: 'METER_READINGS',
      quantity: '3.500',
    });
    // 8 h × 1,500 TZS/h
    expect(component(r, 'LABOUR')).toMatchObject({
      amount: '12000.00',
      basis: 'CALCULATED',
      source: 'ATTENDANCE',
      quantity: '8.00',
    });
    expect(component(r, 'MAINTENANCE')).toMatchObject({ amount: null, basis: 'MISSING' });
    expect(component(r, 'OVERHEADS')).toMatchObject({
      amount: '30000.00',
      basis: 'MEASURED',
      allocatedAmount: null,
    });
    expect(r.totalCost).toBe('105000.00');
    expect(r.costPerKg).toBe('1312.50');
    expect(r.byBasis).toEqual({
      measured: '86000.00',
      calculated: '19000.00',
      estimated: '0.00',
      allocated: '0.00',
    });
    expect(r.measuredPercent).toBe('81.9');
    expect(r.revenue).toBe('200000.00');
    expect(r.revenuePerKg).toBe('2500.00');
    expect(r.marginPerKg).toBe('1187.50');
    expect(r.otherCurrencyInvoices).toBe(1);
    expect(r.pendingExpenses).toBe(1);
  });

  it('shares workspace-wide expenses with a branch by its washed kg', async () => {
    const r = expectStatus(
      await owner.auth(api().get(`/api/v1/costing/cost-per-kg?${period}&branchId=${t.branch.id}`)),
      200,
    );
    expect(r.branch).toMatchObject({ id: t.branch.id });
    expect(r.kgProcessed).toBe('60.00');
    // Rent of 30,000 shared 60 kg / 80 kg.
    expect(component(r, 'OVERHEADS')).toMatchObject({
      amount: '22500.00',
      allocatedAmount: '22500.00',
    });
    expect(r.totalCost).toBe('97500.00');
    expect(r.costPerKg).toBe('1625.00');
    expect(r.byBasis.allocated).toBe('22500.00');
  });

  it('marks components with nothing recorded as missing instead of guessing', async () => {
    const r = expectStatus(
      await owner.auth(api().get(`/api/v1/costing/cost-per-kg?${period}&branchId=${branch2.id}`)),
      200,
    );
    expect(r.kgProcessed).toBe('20.00');
    expect(component(r, 'ELECTRICITY')).toMatchObject({ basis: 'MISSING', amount: null });
    expect(component(r, 'CHEMICALS')).toMatchObject({ basis: 'MISSING' });
    expect(component(r, 'OVERHEADS')).toMatchObject({ amount: '7500.00' });
  });

  it('rejects a reversed or over-long period', async () => {
    expect(
      (await owner.auth(api().get(`/api/v1/costing/cost-per-kg?from=${today}&to=${yesterday}`)))
        .status,
    ).toBe(400);
    expect(
      (await owner.auth(api().get('/api/v1/costing/cost-per-kg?from=2024-01-01&to=2025-06-01')))
        .status,
    ).toBe(400);
  });
});

describe('customer profitability', () => {
  it('shares batch costs by order and the rest by washed kg', async () => {
    const r = expectStatus(await owner.auth(api().get(`/api/v1/costing/customers?${period}`)), 200);
    const a = r.rows.find((x: any) => x.customer.id === f.customerId);
    const b = r.rows.find((x: any) => x.customer.id === customerB);
    // A: 30 kg of batch 1 + 20 kg of batch 3; B: 10 kg of batch 1 + batch 2.
    expect(a).toMatchObject({
      revenue: '200000.00',
      kgProcessed: '50.00',
      directCost: '8250.00',
      allocatedCost: '56750.00',
      profit: '135000.00',
      marginPercent: '67.5',
    });
    expect(b).toMatchObject({
      revenue: '0.00',
      kgProcessed: '30.00',
      directCost: '5950.00',
      allocatedCost: '34050.00',
      profit: '-40000.00',
      marginPercent: null,
    });
    expect(r.totals).toMatchObject({ directCost: '14200.00', allocatedCost: '90800.00' });
    expect(r.includesEstimates).toBe(false);
  });
});

describe('missing rates', () => {
  it('keeps the quantity but leaves the amount out when no tariff is set', async () => {
    await prisma.tenantSettings.update({
      where: { tenantId: t.tenant.id },
      data: { electricityTariffPerKwh: null },
    });
    try {
      const r = expectStatus(await owner.auth(api().get(`/api/v1/costing/batches/${batch1}`)), 200);
      expect(component(r, 'ELECTRICITY')).toMatchObject({
        amount: null,
        basis: 'MISSING',
        quantity: '10.00',
        unit: 'kWh',
        rateMissing: true,
      });
      expect(r.totalCost).toBe('7000.00');
    } finally {
      await prisma.tenantSettings.update({
        where: { tenantId: t.tenant.id },
        data: { electricityTariffPerKwh: '400' },
      });
    }
  });
});

describe('costing access', () => {
  it('needs reports permissions', async () => {
    const driver = await login(t.slug, (await createUser(t.tenant.id, 'driver')).email);
    expect((await driver.auth(api().get(`/api/v1/costing/cost-per-kg?${period}`))).status).toBe(
      403,
    );
    expect((await driver.auth(api().get(`/api/v1/costing/batches/${batch1}`))).status).toBe(403);
    const accountant = await login(t.slug, (await createUser(t.tenant.id, 'accountant')).email);
    expect((await accountant.auth(api().get(`/api/v1/costing/cost-per-kg?${period}`))).status).toBe(
      200,
    );
  });

  it('limits branch-restricted users to their branches', async () => {
    const manager = await login(
      t.slug,
      (await createUser(t.tenant.id, 'branch_manager', { branchIds: [branch2.id] })).email,
    );
    const mine = expectStatus(
      await manager.auth(api().get(`/api/v1/costing/cost-per-kg?${period}`)),
      200,
    );
    expect(mine.kgProcessed).toBe('20.00');
    expect(
      (
        await manager.auth(
          api().get(`/api/v1/costing/cost-per-kg?${period}&branchId=${t.branch.id}`),
        )
      ).status,
    ).toBe(404);
    expect((await manager.auth(api().get(`/api/v1/costing/batches/${batch1}`))).status).toBe(404);
  });

  it('never shows another workspace’s batches or costs', async () => {
    const other = await createTenant('cost2');
    const intruder = await login(other.slug, other.email);
    expect((await intruder.auth(api().get(`/api/v1/costing/batches/${batch1}`))).status).toBe(404);
    expect(
      (
        await intruder.auth(
          api().get(`/api/v1/costing/cost-per-kg?${period}&branchId=${t.branch.id}`),
        )
      ).status,
    ).toBe(404);
    const theirs = expectStatus(
      await intruder.auth(api().get(`/api/v1/costing/cost-per-kg?${period}`)),
      200,
    );
    expect(theirs).toMatchObject({ kgProcessed: '0.00', totalCost: '0.00', costPerKg: null });
    const list = expectStatus(
      await intruder.auth(api().get(`/api/v1/costing/batches?${period}`)),
      200,
    );
    expect(list.data).toEqual([]);
  });
});
