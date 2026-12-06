/**
 * DEVELOPMENT / DEMO SEED — Phase 3 data for the "zanzibar-linen" demo workspace: machines and
 * maintenance, consumables with opening stock, a supplier with a part-received purchase order,
 * expenses, utility meter readings, departments, employees, shifts and attendance, and wash,
 * dry and iron batches with chemical consumption and a QC inspection.
 *
 * All names, rates and figures are fictional demo values, not real tariffs or prices. Records are
 * created through the service functions the API uses, so stock balances, average costs,
 * numbering, order moves and the audit trail are consistent. Only called from prisma/seed.ts,
 * never with NODE_ENV=production.
 */
import {
  batchCompleteSchema,
  batchConsumptionSchema,
  batchCreateSchema,
  departmentInputSchema,
  employeeInputSchema,
  expenseInputSchema,
  goodsReceiptInputSchema,
  inspectionCreateSchema,
  invoiceCreateSchema,
  inventoryItemInputSchema,
  machineInputSchema,
  maintenanceCompleteSchema,
  maintenanceCreateSchema,
  openingStockSchema,
  orderCreateSchema,
  orderTransitionSchema,
  purchaseOrderInputSchema,
  QC_CHECKLIST,
  shiftBulkSchema,
  supplierInputSchema,
  utilityReadingInputSchema,
  type OrderStatus,
} from '@linenflow/shared';
import type { PrismaClient } from '@prisma/client';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../src/lib/dates.js';
import * as finance from '../src/modules/finance/finance.service.js';
import * as orders from '../src/modules/orders/orders.service.js';
import * as attendance from '../src/modules/people/attendance.service.js';
import * as employees from '../src/modules/people/employees.service.js';
import * as expenses from '../src/modules/inventory/expenses.service.js';
import * as purchasing from '../src/modules/inventory/purchasing.service.js';
import * as stock from '../src/modules/inventory/stock.service.js';
import * as batches from '../src/modules/production/batches.service.js';
import * as machines from '../src/modules/production/machines.service.js';
import * as quality from '../src/modules/production/quality.service.js';
import { contextFor, meta } from './seed-operations.js';

const TZ = 'Africa/Dar_es_Salaam';
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Africa/Dar_es_Salaam is UTC+3 all year. */
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+03:00`);

export async function seedProduction(prisma: PrismaClient, tenantId: string) {
  if ((await prisma.machine.count({ where: { tenantId } })) > 0) {
    console.log('  demo production data already present — skipping');
    return;
  }
  const owner = await contextFor(prisma, tenantId, 'owner@zanzibar-linen.test');
  const stn = await prisma.branch.findUniqueOrThrow({
    where: { tenantId_code: { tenantId, code: 'STN' } },
  });
  const today = localDate(new Date(), TZ);
  const day = (offset: number) => formatDateOnly(addDays(parseDateOnly(today), offset));

  // Demo tariffs and the branch's daily target (fictional values).
  await prisma.tenantSettings.update({
    where: { tenantId },
    data: { electricityTariffPerKwh: '357.00', waterTariffPerM3: '1650.00' },
  });
  await prisma.branch.update({ where: { id: stn.id }, data: { dailyTargetKg: '450.00' } });

  // ── Machines and maintenance ──────────────────────────────────────────
  const machine = async (input: Record<string, unknown>) =>
    machines.createMachine(owner, machineInputSchema.parse({ branchId: stn.id, ...input }), meta);
  const w1 = await machine({
    code: 'W-01',
    name: 'Washer-extractor 1',
    type: 'WASHER',
    capacityKg: '60',
    cycleMinutes: 55,
    powerKw: '14',
    waterLitresPerCycle: '720',
    manufacturer: 'Demo Industrial',
    maintenanceIntervalDays: 90,
    nextMaintenanceDue: day(60),
  });
  const w2 = await machine({
    code: 'W-02',
    name: 'Washer-extractor 2',
    type: 'WASHER',
    capacityKg: '35',
    cycleMinutes: 50,
    powerKw: '9',
    waterLitresPerCycle: '450',
    maintenanceIntervalDays: 90,
    nextMaintenanceDue: day(5),
  });
  const w3 = await machine({
    code: 'W-03',
    name: 'Washer-extractor 3',
    type: 'WASHER',
    capacityKg: '25',
    cycleMinutes: 45,
    powerKw: '7',
    waterLitresPerCycle: '320',
  });
  const d1 = await machine({
    code: 'D-01',
    name: 'Tumble dryer 1',
    type: 'DRYER',
    capacityKg: '60',
    cycleMinutes: 40,
    powerKw: '24',
  });
  const i1 = await machine({
    code: 'I-01',
    name: 'Flatwork ironer',
    type: 'IRONER',
    capacityKg: '80',
    cycleMinutes: 45,
    powerKw: '30',
  });

  // A completed service with a cost (records an expense for approval) and an open breakdown.
  const service = await machines.createMaintenance(
    owner,
    maintenanceCreateSchema.parse({
      machineId: w1.id,
      type: 'SCHEDULED',
      title: 'Quarterly service: door seal, bearings, drain valve',
      scheduledFor: today,
    }),
    meta,
  );
  const started = await machines.startMaintenance(owner, service.id, service.version, meta);
  await machines.completeMaintenance(
    owner,
    service.id,
    maintenanceCompleteSchema.parse({
      version: started.version,
      resolution: 'Door seal replaced, bearings greased, drain valve cleaned.',
      performedBy: 'Visiting technician (demo)',
      cost: '185000',
    }),
    meta,
  );
  await machines.createMaintenance(
    owner,
    maintenanceCreateSchema.parse({
      machineId: w3.id,
      type: 'BREAKDOWN',
      title: 'Drum does not turn; motor trips the breaker',
      description: 'Reported by the morning shift. Machine isolated.',
    }),
    meta,
  );

  // ── Consumables, supplier and purchasing ──────────────────────────────
  const ITEMS = [
    ['DET-PWD', 'Laundry detergent powder', 'DETERGENT', 'KG', '40', '420', '4200'],
    ['ALK-BST', 'Alkali booster', 'CHEMICAL', 'LITRE', '20', '120', '3800'],
    ['OXY-BLC', 'Oxygen bleach', 'BLEACH', 'LITRE', '15', '90', '5200'],
    ['SOFT-01', 'Fabric softener', 'SOFTENER', 'LITRE', '15', '60', '3500'],
    ['BAG-LND', 'Laundry bag (reusable)', 'BAGS', 'PIECE', '50', '300', '2500'],
    ['PKG-FLM', 'Packing film', 'PACKAGING', 'ROLL', '4', '6', '45000'],
  ] as const;
  const item: Record<string, string> = {};
  for (const [sku, name, category, unit, reorderLevel, qty, cost] of ITEMS) {
    const created = await stock.createItem(
      owner,
      inventoryItemInputSchema.parse({ sku, name, category, unit, reorderLevel }),
      meta,
    );
    item[sku] = created.id;
    await stock.recordOpening(
      owner,
      openingStockSchema.parse({
        branchId: stn.id,
        itemId: created.id,
        quantity: qty,
        unitCost: cost,
      }),
      meta,
    );
  }

  const supplier = await purchasing.createSupplier(
    owner,
    supplierInputSchema.parse({
      code: 'MCS',
      name: 'Mlandege Cleaning Supplies',
      contactName: 'Said Mohamed',
      phone: '+255777200301',
      email: 'orders@mlandege-supplies.test',
      address: 'Mlandege Street, Zanzibar City',
      paymentTermsDays: 30,
    }),
    meta,
  );
  const po = await purchasing.createPurchaseOrder(
    owner,
    purchaseOrderInputSchema.parse({
      supplierId: supplier.id,
      branchId: stn.id,
      orderDate: day(-6),
      expectedDate: day(-1),
      lines: [
        { itemId: item['DET-PWD'], quantity: '200', unitCost: '4400' },
        { itemId: item['OXY-BLC'], quantity: '60', unitCost: '5000' },
      ],
    }),
    meta,
  );
  const approved = await purchasing.approvePurchaseOrder(owner, po.id, po.version, meta);
  // The detergent arrived in full; the bleach is still to come.
  await purchasing.receiveGoods(
    owner,
    po.id,
    goodsReceiptInputSchema.parse({
      receivedAt: new Date(Date.now() - 26 * HOUR).toISOString(),
      supplierRef: 'DN-MCS-0412',
      lines: [
        { lineId: approved.lines.find((l) => l.item.id === item['DET-PWD'])!.id, quantity: '200' },
      ],
    }),
    meta,
  );

  // ── Expenses and meter readings ──────────────────────────────────────
  const expense = async (input: Record<string, unknown>, approve = true) => {
    const e = await expenses.createExpense(owner, expenseInputSchema.parse(input), meta);
    if (approve)
      await expenses.decideExpense(owner, e.id, { version: e.version, approve: true }, meta);
    return e;
  };
  await expense({
    category: 'RENT',
    description: 'Workshop rent for the month (whole workspace)',
    amount: '650000',
    expenseDate: day(-5),
    paymentMethod: 'BANK_TRANSFER',
    reference: 'DEMO-RENT',
  });
  await expense({
    category: 'FUEL',
    description: 'Diesel for the delivery van',
    amount: '240000',
    expenseDate: day(-1),
    branchId: stn.id,
    paymentMethod: 'CASH',
  });
  await expense(
    {
      category: 'SUPPLIES',
      description: 'Hangers and labels',
      amount: '65000',
      expenseDate: today,
      branchId: stn.id,
      supplierId: supplier.id,
    },
    false,
  );
  // The maintenance cost above is waiting for approval; approve it.
  const maintenanceExpense = await prisma.expense.findFirstOrThrow({
    where: { tenantId, maintenanceId: service.id },
  });
  await expenses.decideExpense(
    owner,
    maintenanceExpense.id,
    { version: maintenanceExpense.version, approve: true },
    meta,
  );

  const readings: [string, 'ELECTRICITY' | 'WATER', string][] = [];
  for (let i = 6, kwh = 48210, m3 = 3120; i >= 0; i--) {
    readings.push([day(-i), 'ELECTRICITY', kwh.toFixed(2)], [day(-i), 'WATER', m3.toFixed(2)]);
    kwh += 205 + ((i * 37) % 40);
    m3 += 3.2 + ((i * 7) % 5) / 10;
  }
  for (const [readingDate, type, meterValue] of readings) {
    await expenses.createReading(
      owner,
      utilityReadingInputSchema.parse({ branchId: stn.id, type, readingDate, meterValue }),
      meta,
    );
  }

  // ── People ────────────────────────────────────────────────────────────
  const dept: Record<string, string> = {};
  for (const [code, name] of [
    ['WASH', 'Washing'],
    ['FIN', 'Drying & finishing'],
    ['QC', 'Quality control'],
  ] as const) {
    dept[code] = (
      await employees.createDepartment(owner, departmentInputSchema.parse({ code, name }), meta)
    ).id;
  }
  const userId = async (email: string) =>
    (await prisma.user.findFirstOrThrow({ where: { tenantId, email } })).id;
  const STAFF = [
    ['Hamisi Bakari', 'Production Supervisor', 'WASH', '3500', 'supervisor@zanzibar-linen.test'],
    ['Salum Omar', 'Washer Operator', 'WASH', '2200', 'operator@zanzibar-linen.test'],
    ['Mwanaisha Said', 'QC Officer', 'QC', '2600', 'qc@zanzibar-linen.test'],
    ['Rukia Mussa', 'Finishing Operator', 'FIN', '2000', null],
    ['Abdallah Khamis', 'Washer Operator', 'WASH', '2000', null],
  ] as const;
  const staff: Record<string, string> = {};
  for (const [name, jobTitle, d, hourlyCost, email] of STAFF) {
    const e = await employees.createEmployee(
      owner,
      employeeInputSchema.parse({
        name,
        jobTitle,
        departmentId: dept[d],
        branchId: stn.id,
        hourlyCost,
        userId: email ? await userId(email) : null,
        hireDate: '2025-03-01',
      }),
      meta,
    );
    staff[name] = e.id;
  }
  // Day shifts for the last six days and the next two, and attendance for the days worked.
  const dates = Array.from({ length: 8 }, (_, i) => day(i - 6));
  await attendance.bulkCreateShifts(
    owner,
    shiftBulkSchema.parse({
      employeeIds: Object.values(staff),
      dates,
      branchId: stn.id,
      startTime: '07:00',
      endTime: '15:00',
      task: 'Day shift',
    }),
    meta,
  );
  const shifts = await prisma.shift.findMany({
    where: { tenantId, startsAt: { lt: new Date(Date.now() - 9 * HOUR) } },
    orderBy: { startsAt: 'asc' },
  });
  for (const [n, s] of shifts.entries()) {
    // Everyone attends; one late arrival and one early finish for variety.
    const lateMinutes = n % 11 === 3 ? 25 : (n % 5) - 2;
    const earlyMinutes = n % 13 === 6 ? 60 : 0;
    await attendance.createAttendance(
      owner,
      {
        employeeId: s.employeeId,
        shiftId: s.id,
        clockInAt: new Date(s.startsAt.getTime() + lateMinutes * 60_000).toISOString(),
        clockOutAt: new Date(s.endsAt.getTime() - earlyMinutes * 60_000).toISOString(),
      },
      meta,
    );
  }

  // ── Production ────────────────────────────────────────────────────────
  const customers = Object.fromEntries(
    (
      await prisma.customer.findMany({
        where: { tenantId },
        include: { locations: { where: { isDefault: true }, select: { id: true } } },
      })
    ).map((c) => [c.code, { id: c.id, locationId: c.locations[0]?.id ?? null }]),
  );
  const service_ = await prisma.service.findFirstOrThrow({ where: { tenantId, code: 'WI' } });
  const cat = Object.fromEntries(
    (await prisma.linenCategory.findMany({ where: { tenantId } })).map((c) => [c.code, c.id]),
  );
  const order = async (code: string, lines: [string, number][]) => {
    let o = await orders.createOrder(
      owner,
      orderCreateSchema.parse({
        customerId: customers[code]!.id,
        branchId: stn.id,
        locationId: customers[code]!.locationId,
        initialStatus: 'RECEIVED',
        items: lines.map(([c, qty]) => ({
          serviceId: service_.id,
          linenCategoryId: cat[c],
          qtyExpected: qty,
        })),
      }),
      meta,
    );
    o = await orders.transitionOrder(
      owner,
      o.id,
      orderTransitionSchema.parse({
        to: 'COUNTED_SORTED' satisfies OrderStatus,
        version: o.version,
        // Linen sold by the kilogram is weighed when it is sorted.
        weights: o.items
          .filter((i) => i.unit === 'KG')
          .map((i) => ({ itemId: i.id, weightKg: String(i.qtyExpected) })),
      }),
      meta,
    );
    return o;
  };
  const run = async (input: Record<string, unknown>) => {
    const b = await batches.createBatch(owner, batchCreateSchema.parse(input), meta);
    return batches.startBatch(owner, b.id, { version: b.version }, meta);
  };
  const consume = (id: string, lines: [string, string][]) =>
    batches.recordConsumption(
      owner,
      id,
      batchConsumptionSchema.parse({
        items: lines.map(([sku, quantity]) => ({ itemId: item[sku], quantity })),
      }),
      meta,
    );
  const complete = (b: { id: string; version: number }, extra: Record<string, unknown> = {}) =>
    batches.completeBatch(
      owner,
      b.id,
      batchCompleteSchema.parse({ version: b.version, ...extra }),
      meta,
    );
  const transition = async (orderId: string, to: OrderStatus, withCounts = false) => {
    const o = await orders.getOrder(owner, orderId);
    return orders.transitionOrder(
      owner,
      orderId,
      orderTransitionSchema.parse({
        to,
        version: o.version,
        counts: withCounts
          ? o.items.map((i) => ({
              itemId: i.id,
              quantity: i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected,
            }))
          : undefined,
      }),
      meta,
    );
  };
  const inspect = (orderId: string, passed: boolean, pieces: number) =>
    quality.createInspection(
      owner,
      inspectionCreateSchema.parse({
        orderId,
        result: passed ? 'PASSED' : 'FAILED',
        checklist: QC_CHECKLIST.map((key) => ({
          key,
          passed: passed || key !== 'STAINS',
          note: passed || key !== 'STAINS' ? null : 'Grey marks on several sheets',
        })),
        piecesInspected: pieces,
        countMatches: true,
        rewashPieces: passed ? 0 : 6,
        stainedPieces: 0,
      }),
      meta,
    );

  /**
   * Demo history: on each of the last five days one mixed-linen order (sold by the kilogram) is
   * washed in several loads, dried, ironed, checked, delivered and invoiced. The services stamp
   * the current time, so the batches' start and end times (and their stock movements and
   * inspections) are moved back to that day afterwards to give the reports a believable week.
   */
  const HISTORY: [offset: number, customer: string, kg: number, failQc: boolean][] = [
    [-5, 'SHH', 260, false],
    [-4, 'KDV', 320, true],
    [-3, 'PSS', 180, false],
    [-2, 'SHH', 310, false],
    [-1, 'KDV', 290, false],
  ];
  const washers = [w1, w2];
  /** Start time for the next back-dated batch. */
  let clock = 0;
  const backdate = async (batchId: string, minutes: number) => {
    const startedAt = new Date(clock);
    const completedAt = new Date(clock + minutes * MINUTE);
    clock = completedAt.getTime() + 5 * MINUTE;
    const batch = await prisma.productionBatch.update({
      where: { id: batchId },
      data: { createdAt: startedAt, startedAt, completedAt },
    });
    // Completing the batch just now added no run time; credit the machine with the back-dated run.
    if (batch.machineId) {
      await prisma.machine.update({
        where: { id: batch.machineId },
        data: { operatingHours: { increment: (minutes / 60).toFixed(1) } },
      });
    }
    await prisma.stockMovement.updateMany({
      where: { tenantId, batchId },
      data: { createdAt: startedAt },
    });
  };

  for (const [offset, code, kg, failQc] of HISTORY) {
    const date = day(offset);
    const o = await order(code, [['MIXED', kg]]);
    clock = at(date, '07:30').getTime();
    const wash = async (load: number, n: number, rewash = false) => {
      const washer = washers[n % 2]!;
      const metered = washer.id === w1.id;
      const b = await run({
        branchId: stn.id,
        stage: 'WASH',
        machineId: washer.id,
        operatorId: staff[n % 2 ? 'Abdallah Khamis' : 'Salum Omar'],
        programme: rewash ? 'Stain treatment 70°C' : 'Mixed linen 60°C',
        weightKg: String(load),
        isRewash: rewash,
        orders: [{ orderId: o.id }],
      });
      await consume(b.id, [
        ['DET-PWD', (load * 0.028).toFixed(2)],
        ['ALK-BST', (load * 0.012).toFixed(2)],
        ...(rewash ? ([['OXY-BLC', (load * 0.02).toFixed(2)]] as [string, string][]) : []),
      ]);
      const done = await complete(
        await batches.getBatch(owner, b.id),
        metered
          ? { energyKwh: (load * 0.22).toFixed(2), waterLitres: (load * 11.5).toFixed(1) }
          : {},
      );
      await backdate(done.id, washer.cycleMinutes ?? 50);
    };
    const finish = async (stage: 'DRY' | 'IRON', total: number) => {
      const m = stage === 'DRY' ? d1 : i1;
      const cap = Number(m.capacityKg);
      for (let left = total; left > 0; left -= cap) {
        const b = await run({
          branchId: stn.id,
          stage,
          machineId: m.id,
          operatorId: staff['Rukia Mussa'],
          weightKg: String(Math.min(cap, left)),
          orders: [{ orderId: o.id }],
        });
        await backdate((await complete(b)).id, m.cycleMinutes ?? 40);
      }
    };
    const process = async (total: number, rewash = false) => {
      let n = 0;
      for (let left = total; left > 0; n++) {
        const cap = Number(washers[n % 2]!.capacityKg);
        const load = Math.min(left, cap - 2);
        await wash(load, n, rewash);
        left -= load;
      }
      await finish('DRY', total);
      await finish('IRON', total);
      await transition(o.id, 'QUALITY_CONTROL');
    };
    await process(kg);
    if (failQc) {
      const failed = await inspect(o.id, false, kg);
      await prisma.qualityInspection.update({
        where: { id: failed.id },
        data: { createdAt: new Date(clock) },
      });
      await process(18, true);
    }
    const passed = await inspect(o.id, true, kg);
    await prisma.qualityInspection.update({
      where: { id: passed.id },
      data: { createdAt: new Date(clock), approvedAt: new Date(clock) },
    });
    await transition(o.id, 'READY_FOR_DELIVERY');
    await transition(o.id, 'DELIVERED', true);
    const invoice = await finance.createInvoice(
      owner,
      invoiceCreateSchema.parse({ customerId: customers[code]!.id, orderIds: [o.id] }),
      meta,
    );
    await finance.issueInvoice(owner, invoice.id, { issueDate: date }, meta);
  }

  // Today's work: loads in progress and on the board.
  const shh = await order('SHH', [
    ['SHEET-K', 30],
    ['PILLOW', 60],
  ]);
  const nbr = await order('NBR', [
    ['SHEET-S', 25],
    ['TOWEL-B', 20],
  ]);
  const kdv = await order('KDV', [
    ['TOWEL-B', 30],
    ['TOWEL-H', 30],
  ]);
  const pss = await order('PSS', [
    ['TOWEL-B', 25],
    ['BATHMAT', 15],
  ]);

  // Wash 1: two hotels on W-01, weighed per order, read from the washer's own meter.
  let b1 = await run({
    branchId: stn.id,
    stage: 'WASH',
    machineId: w1.id,
    operatorId: staff['Salum Omar'],
    programme: 'Hotel white 60°C',
    weightKg: '52.5',
    orders: [
      { orderId: shh.id, weightKg: '33.0' },
      { orderId: nbr.id, weightKg: '19.5' },
    ],
  });
  b1 = await consume(b1.id, [
    ['DET-PWD', '1.6'],
    ['ALK-BST', '0.8'],
    ['OXY-BLC', '0.5'],
  ]).then(() => batches.getBatch(owner, b1.id));
  clock = Date.now() - 4 * HOUR;
  const b1Done = await complete(b1, { energyKwh: '11.8', waterLitres: '690' });
  await backdate(b1Done.id, 55);

  // Wash 2: villa towels on W-02, no meter readings (energy and water are estimated).
  let b2 = await run({
    branchId: stn.id,
    stage: 'WASH',
    machineId: w2.id,
    operatorId: staff['Abdallah Khamis'],
    programme: 'Towels 60°C',
    weightKg: '31',
    orders: [{ orderId: kdv.id }],
  });
  b2 = await consume(b2.id, [
    ['DET-PWD', '1.0'],
    ['SOFT-01', '0.4'],
  ]).then(() => batches.getBatch(owner, b2.id));
  clock = Date.now() - 4 * HOUR;
  await backdate((await complete(b2)).id, 50);

  // Wash 3: the spa's towels are in the washer now.
  const b3 = await run({
    branchId: stn.id,
    stage: 'WASH',
    machineId: w1.id,
    operatorId: staff['Salum Omar'],
    weightKg: '24',
    orders: [{ orderId: pss.id }],
  });
  await consume(b3.id, [['DET-PWD', '0.8']]);

  // The hotels' load goes through the dryer and the ironer, then to QC.
  const dry = await run({
    branchId: stn.id,
    stage: 'DRY',
    machineId: d1.id,
    operatorId: staff['Rukia Mussa'],
    weightKg: b1Done.weightKg,
    orders: [{ orderId: shh.id }, { orderId: nbr.id }],
  });
  await backdate((await complete(dry, { energyKwh: '19.2' })).id, 40);
  const iron = await run({
    branchId: stn.id,
    stage: 'IRON',
    machineId: i1.id,
    operatorId: staff['Rukia Mussa'],
    orders: [{ orderId: shh.id }],
    weightKg: '33.0',
  });
  await backdate((await complete(iron)).id, 45);

  // QC for the hotel's order: passed by someone who may approve, so it moves on to packing.
  await transition(shh.id, 'QUALITY_CONTROL');
  await inspect(shh.id, true, 90);

  console.log(
    '  demo production data created (machines, stock, purchasing, expenses, meters, staff, batches, QC)',
  );
}
