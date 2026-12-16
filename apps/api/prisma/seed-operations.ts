/**
 * DEVELOPMENT / DEMO SEED — operations data for the "zanzibar-linen" demo workspace: catalog,
 * price lists, customers with locations, contacts and a contract, vehicles, and orders spread
 * across the workflow with runs, an automatic discrepancy, invoices, payments, a credit note,
 * quotations (a draft, one awaiting an answer and one accepted) and a monthly recurring invoice.
 *
 * All names are fictional demo data. Records are created through the same service functions the
 * API uses, so numbering, counts, discrepancies, balances and the audit trail are consistent.
 * Only called from prisma/seed.ts, never with NODE_ENV=production.
 */
import { localDate } from '../src/lib/dates.js';
import { loadEntitlements } from '../src/lib/entitlements.js';
import {
  contactInputSchema,
  contractInputSchema,
  customerInputSchema,
  creditNoteCreateSchema,
  invoiceCreateSchema,
  linenCategoryInputSchema,
  locationInputSchema,
  orderCreateSchema,
  orderTransitionSchema,
  paymentCreateSchema,
  priceListInputSchema,
  quotationInputSchema,
  recurringInvoiceInputSchema,
  priceListItemsSchema,
  runCreateSchema,
  serviceInputSchema,
  stopCompleteSchema,
  vehicleInputSchema,
  type OrderStatus,
} from '@linenflow/shared';
import type { PrismaClient } from '@prisma/client';
import { effectivePermissions } from '../src/lib/permissions.js';
import type { RequestMeta } from '../src/lib/request-meta.js';
import { tenantDb } from '../src/lib/tenant-db.js';
import type { AuthContext } from '../src/middleware/authenticate.js';
import * as catalog from '../src/modules/catalog/catalog.service.js';
import * as customers from '../src/modules/customers/customers.service.js';
import * as creditNotes from '../src/modules/finance/credit-notes.service.js';
import * as finance from '../src/modules/finance/finance.service.js';
import * as quotations from '../src/modules/finance/quotations.service.js';
import * as recurring from '../src/modules/finance/recurring-invoices.service.js';
import * as logistics from '../src/modules/logistics/logistics.service.js';
import * as orders from '../src/modules/orders/orders.service.js';
import * as pricing from '../src/modules/pricing/pricing.service.js';

export const meta: RequestMeta = { ip: null, userAgent: 'linenflow-seed', requestId: null };

export async function contextFor(prisma: PrismaClient, tenantId: string, email: string) {
  const user = await prisma.user.findFirstOrThrow({
    where: { tenantId, email },
    include: {
      role: { include: { permissions: { select: { permissionKey: true } } } },
      branches: { select: { branchId: true } },
    },
  });
  const branchIds = user.branches.map((b) => b.branchId);
  const auth: AuthContext = {
    userId: user.id,
    tenantId,
    sessionId: 'seed',
    roleId: user.roleId,
    roleKey: user.role.key,
    roleIsProtected: user.role.isProtected,
    audience: user.role.audience,
    customerId: user.role.audience === 'CUSTOMER' ? user.customerId : null,
    permissions: effectivePermissions(user.role),
    features: (await loadEntitlements(tenantId)).features,
    subscriptionAccess: 'active',
    branchIds,
    allBranches: branchIds.length === 0,
    db: tenantDb(tenantId),
  };
  return auth;
}

const SERVICES = [
  { code: 'WI', name: 'Wash & iron', sortOrder: 1 },
  { code: 'WF', name: 'Wash & fold', sortOrder: 2 },
  { code: 'DC', name: 'Dry cleaning', sortOrder: 3 },
];

/** [code, name, standard weight kg, unit, wash & iron price, wash & fold price] */
const CATEGORIES: [string, string, string, 'PIECE' | 'KG', number, number][] = [
  ['SHEET-K', 'Bed sheet (king)', '0.900', 'PIECE', 2200, 1600],
  ['SHEET-S', 'Bed sheet (single)', '0.600', 'PIECE', 1600, 1200],
  ['DUVET', 'Duvet cover', '1.200', 'PIECE', 3500, 2600],
  ['PILLOW', 'Pillowcase', '0.150', 'PIECE', 600, 450],
  ['TOWEL-B', 'Bath towel', '0.700', 'PIECE', 1500, 1100],
  ['TOWEL-H', 'Hand towel', '0.250', 'PIECE', 700, 500],
  ['TOWEL-P', 'Pool towel', '0.800', 'PIECE', 1700, 1300],
  ['BATHMAT', 'Bath mat', '0.400', 'PIECE', 900, 700],
  ['TABLE', 'Table cloth', '0.500', 'PIECE', 1800, 1300],
  ['NAPKIN', 'Napkin', '0.080', 'PIECE', 350, 250],
  ['UNIFORM', 'Staff uniform', '0.500', 'PIECE', 2500, 1800],
  ['MIXED', 'Mixed linen (by weight)', '1.000', 'KG', 3000, 2400],
];

const CUSTOMERS = [
  {
    code: 'SHH',
    name: 'Shangani Heritage Hotel',
    type: 'HOTEL' as const,
    email: 'housekeeping@shangani-heritage.test',
    phone: '+255777100201',
    tin: '100-200-301',
    vrn: '40-012345-A',
    billingAddress: 'Shangani Street, Stone Town',
    city: 'Zanzibar City',
    paymentTermsDays: 30,
    location: {
      name: 'Main building',
      address: 'Shangani Street, Stone Town',
      city: 'Zanzibar City',
    },
    contact: {
      name: 'Mariam Hassan',
      jobTitle: 'Executive Housekeeper',
      email: 'mariam@shangani-heritage.test',
    },
  },
  {
    code: 'NBR',
    name: 'Nungwi Beach Resort',
    type: 'HOTEL' as const,
    email: 'accounts@nungwi-beach.test',
    phone: '+255777100302',
    tin: '100-200-402',
    billingAddress: 'Beach Road, Nungwi',
    city: 'Nungwi',
    paymentTermsDays: 15,
    location: { name: 'Resort laundry dock', address: 'Beach Road, Nungwi', city: 'Nungwi' },
    contact: {
      name: 'Ali Makame',
      jobTitle: 'Rooms Division Manager',
      email: 'ali@nungwi-beach.test',
    },
  },
  {
    code: 'KDV',
    name: 'Kendwa Sunset Villas',
    type: 'VILLA' as const,
    email: 'stay@kendwa-sunset.test',
    phone: '+255777100403',
    billingAddress: 'Kendwa Rocks Road, Kendwa',
    city: 'Kendwa',
    paymentTermsDays: 30,
    location: { name: 'Villa reception', address: 'Kendwa Rocks Road, Kendwa', city: 'Kendwa' },
    contact: { name: 'Neema Joseph', jobTitle: 'Villa Manager', email: 'neema@kendwa-sunset.test' },
  },
  {
    code: 'PSS',
    name: 'Paje Spice Spa',
    type: 'SPA' as const,
    email: 'hello@paje-spice-spa.test',
    phone: '+255777100504',
    billingAddress: 'Paje Beach, South Coast',
    city: 'Paje',
    paymentTermsDays: 7,
    location: { name: 'Spa', address: 'Paje Beach, South Coast', city: 'Paje' },
    contact: {
      name: 'Halima Abdalla',
      jobTitle: 'Spa Manager',
      email: 'halima@paje-spice-spa.test',
    },
  },
  {
    code: 'DSK',
    name: 'Darajani Seafood Kitchen',
    type: 'RESTAURANT' as const,
    email: 'kitchen@darajani-seafood.test',
    phone: '+255777100605',
    billingAddress: 'Darajani Road, Stone Town',
    city: 'Zanzibar City',
    paymentTermsDays: 14,
    location: { name: 'Restaurant', address: 'Darajani Road, Stone Town', city: 'Zanzibar City' },
    contact: { name: 'Yusuf Ramadhani', jobTitle: 'Owner', email: 'yusuf@darajani-seafood.test' },
  },
];

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

export async function seedOperations(prisma: PrismaClient, tenantId: string) {
  if ((await prisma.customer.count({ where: { tenantId } })) > 0) {
    console.log('  demo operations data already present — skipping');
    return;
  }
  const stoneTown = await prisma.branch.findUniqueOrThrow({
    where: { tenantId_code: { tenantId, code: 'STN' } },
  });
  // The demo runs are in Stone Town, so the demo driver must work there. Workspaces seeded by an
  // earlier version of this script had the driver in Nungwi.
  const driverUser = await prisma.user.findFirstOrThrow({
    where: { tenantId, email: 'driver@zanzibar-linen.test' },
    include: { branches: { select: { branchId: true } } },
  });
  if (!driverUser.branches.some((b) => b.branchId === stoneTown.id)) {
    await prisma.userBranch.deleteMany({ where: { tenantId, userId: driverUser.id } });
    await prisma.userBranch.create({
      data: { tenantId, userId: driverUser.id, branchId: stoneTown.id },
    });
  }
  const owner = await contextFor(prisma, tenantId, 'owner@zanzibar-linen.test');
  const driver = await contextFor(prisma, tenantId, 'driver@zanzibar-linen.test');

  // Catalog and the default price list.
  const services: Record<string, string> = {};
  for (const s of SERVICES) {
    services[s.code] = (await catalog.createService(owner, serviceInputSchema.parse(s), meta)).id;
  }
  const categories: Record<string, string> = {};
  for (const [i, [code, name, weight, unit]] of CATEGORIES.entries()) {
    const c = await catalog.createLinenCategory(
      owner,
      linenCategoryInputSchema.parse({
        code,
        name,
        defaultUnit: unit,
        standardWeightKg: weight,
        sortOrder: i + 1,
      }),
      meta,
    );
    categories[code] = c.id;
  }
  const standard = await pricing.createPriceList(
    owner,
    priceListInputSchema.parse({ name: 'Standard rates 2026', currency: 'TZS', isDefault: true }),
    meta,
  );
  await pricing.replacePriceListItems(
    owner,
    standard.id,
    priceListItemsSchema.parse({
      items: CATEGORIES.flatMap(([code, , , unit, wi, wf]) => [
        { serviceId: services.WI, linenCategoryId: categories[code], unit, unitPrice: String(wi) },
        { serviceId: services.WF, linenCategoryId: categories[code], unit, unitPrice: String(wf) },
      ]).concat([
        {
          serviceId: services.DC!,
          linenCategoryId: categories.UNIFORM!,
          unit: 'PIECE',
          unitPrice: '6000',
        },
      ]),
    }),
    meta,
  );

  // Customers, locations and contacts.
  const cust: Record<string, { id: string; locationId: string }> = {};
  for (const c of CUSTOMERS) {
    const { location, contact, ...fields } = c;
    const created = await customers.createCustomer(owner, customerInputSchema.parse(fields), meta);
    const loc = await customers.createLocation(
      owner,
      created.id,
      locationInputSchema.parse({ ...location, isDefault: true }),
      meta,
    );
    await customers.createContact(
      owner,
      created.id,
      contactInputSchema.parse({ ...contact, isPrimary: true, receivesInvoices: true }),
      meta,
    );
    cust[c.code] = { id: created.id, locationId: loc.id };
  }

  // A contract with negotiated rates for the resort.
  const resortList = await pricing.createPriceList(
    owner,
    priceListInputSchema.parse({
      name: 'Nungwi Beach Resort contract rates',
      currency: 'TZS',
      customerId: cust.NBR!.id,
    }),
    meta,
  );
  await pricing.replacePriceListItems(
    owner,
    resortList.id,
    priceListItemsSchema.parse({
      items: CATEGORIES.filter(([, , , unit]) => unit === 'PIECE').map(([code, , , unit, wi]) => ({
        serviceId: services.WI,
        linenCategoryId: categories[code],
        unit,
        unitPrice: String(Math.round(wi * 0.85)),
        expressSurchargePct: '30',
      })),
    }),
    meta,
  );
  const contract = await customers.createContract(
    owner,
    cust.NBR!.id,
    contractInputSchema.parse({
      reference: 'CTR-NBR-2026',
      title: 'Annual linen service agreement',
      startDate: `${new Date().getUTCFullYear()}-01-01`,
      endDate: `${new Date().getUTCFullYear()}-12-31`,
      turnaroundHours: 24,
      maxLossRatePct: '0.5',
      minimumMonthlyValue: '1500000',
      priceListId: resortList.id,
    }),
    meta,
  );
  await customers.setContractStatus(owner, contract.id, 'ACTIVE', meta);

  const vehicle = await logistics.createVehicle(
    owner,
    vehicleInputSchema.parse({
      registration: 'Z 482 KT',
      description: 'Toyota Hiace van',
      capacityKg: '800',
    }),
    meta,
  );
  await logistics.createVehicle(
    owner,
    vehicleInputSchema.parse({
      registration: 'Z 517 MD',
      description: 'Pick-up truck',
      capacityKg: '1000',
    }),
    meta,
  );

  // Orders across the workflow.
  type Line = [service: string, category: string, qty: number];
  const newOrder = (
    code: string,
    lines: Line[],
    opts: { received?: boolean; express?: boolean; reference?: string } = {},
  ) =>
    orders.createOrder(
      owner,
      orderCreateSchema.parse({
        customerId: cust[code]!.id,
        branchId: stoneTown.id,
        locationId: cust[code]!.locationId,
        initialStatus: opts.received ? 'RECEIVED' : 'SCHEDULED_COLLECTION',
        isExpress: opts.express ?? false,
        collectionDate: opts.received ? null : new Date().toISOString(),
        customerReference: opts.reference ?? null,
        items: lines.map(([s, cat, qty]) => ({
          serviceId: services[s],
          linenCategoryId: categories[cat],
          qtyExpected: qty,
        })),
      }),
      meta,
    );
  type Order = Awaited<ReturnType<typeof newOrder>>;
  const move = async (order: Order, to: OrderStatus, counts?: number[]) =>
    orders.transitionOrder(
      owner,
      order.id,
      orderTransitionSchema.parse({
        to,
        version: order.version,
        counts: counts?.map((quantity, i) => ({ itemId: order.items[i]!.id, quantity })),
      }),
      meta,
    );
  const walk = async (order: Order, steps: (OrderStatus | [OrderStatus, number[]])[]) => {
    let o = order;
    for (const step of steps) o = await (Array.isArray(step) ? move(o, ...step) : move(o, step));
    return o;
  };
  const sameCounts = (o: Order) =>
    o.items.map((i) => i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected);
  const toReady: OrderStatus[] = [
    'COUNTED_SORTED',
    'WASHING',
    'DRYING',
    'IRONING',
    'QUALITY_CONTROL',
    'PACKING',
    'READY_FOR_DELIVERY',
  ];

  // 1. Today's collection, on a planned run for the driver.
  const toCollect = await newOrder('SHH', [
    ['WI', 'SHEET-K', 120],
    ['WI', 'PILLOW', 240],
    ['WI', 'TOWEL-B', 160],
  ]);
  const toCollect2 = await newOrder('KDV', [
    ['WI', 'SHEET-S', 40],
    ['WI', 'TOWEL-B', 40],
  ]);
  await logistics.createRun(
    owner,
    runCreateSchema.parse({
      branchId: stoneTown.id,
      scheduledDate: isoDate(new Date()),
      driverId: driver.userId,
      vehicleId: vehicle.id,
      stops: [
        { orderId: toCollect.id, type: 'COLLECTION' },
        { orderId: toCollect2.id, type: 'COLLECTION' },
      ],
    }),
    meta,
  );

  // 2. Collected by the driver, received with two sheets missing (automatic shortage).
  const shortage = await newOrder('NBR', [
    ['WI', 'SHEET-K', 200],
    ['WI', 'TOWEL-P', 80],
  ]);
  const collectionRun = await logistics.createRun(
    owner,
    runCreateSchema.parse({
      branchId: stoneTown.id,
      scheduledDate: isoDate(new Date()),
      driverId: driver.userId,
      vehicleId: vehicle.id,
      stops: [{ orderId: shortage.id, type: 'COLLECTION' }],
    }),
    meta,
  );
  await logistics.startRun(driver, collectionRun.id, meta);
  await logistics.completeStop(
    driver,
    collectionRun.id,
    collectionRun.stops[0]!.id,
    stopCompleteSchema.parse({
      outcome: 'COMPLETED',
      recipientName: 'Ali Makame',
      counts: shortage.items.map((i) => ({ itemId: i.id, quantity: i.qtyExpected })),
    }),
    meta,
  );
  let o = await orders.getOrder(owner, shortage.id);
  await move(o, 'RECEIVED', [198, 80]);

  // 3–5. Drop-offs in production.
  await walk(
    await newOrder(
      'DSK',
      [
        ['WF', 'TABLE', 30],
        ['WF', 'NAPKIN', 150],
      ],
      { received: true },
    ),
    ['COUNTED_SORTED', 'WASHING'],
  );
  await walk(
    await newOrder(
      'PSS',
      [
        ['WF', 'TOWEL-H', 120],
        ['WF', 'BATHMAT', 20],
      ],
      { received: true, express: true },
    ),
    ['COUNTED_SORTED', 'WASHING', 'DRYING', 'QUALITY_CONTROL'],
  );
  const held = await newOrder('KDV', [['DC', 'UNIFORM', 12]], {
    received: true,
    reference: 'PO-KDV-0412',
  });
  await orders.holdOrder(
    owner,
    held.id,
    { version: held.version, reason: 'Awaiting customer approval for stain treatment' },
    meta,
  );

  // 6. Ready for delivery, on tomorrow's delivery run.
  const ready = await walk(
    await newOrder(
      'SHH',
      [
        ['WI', 'SHEET-K', 90],
        ['WI', 'DUVET', 45],
      ],
      { received: true, reference: 'PO-SHH-1187' },
    ),
    toReady,
  );
  await logistics.createRun(
    owner,
    runCreateSchema.parse({
      branchId: stoneTown.id,
      scheduledDate: isoDate(new Date(Date.now() + 86_400_000)),
      driverId: driver.userId,
      vehicleId: vehicle.id,
      stops: [{ orderId: ready.id, type: 'DELIVERY' }],
    }),
    meta,
  );

  // 7. Delivered, not yet invoiced.
  o = await walk(
    await newOrder(
      'NBR',
      [
        ['WI', 'SHEET-S', 60],
        ['WI', 'TOWEL-B', 60],
      ],
      { received: true },
    ),
    toReady,
  );
  await move(o, 'DELIVERED', sameCounts(o));

  // 8. Delivered and invoiced 40 days ago: overdue, partly paid.
  o = await walk(
    await newOrder(
      'DSK',
      [
        ['WF', 'TABLE', 40],
        ['WF', 'NAPKIN', 200],
      ],
      { received: true },
    ),
    toReady,
  );
  const overdueOrder = await move(o, 'DELIVERED', sameCounts(o));
  const overdue = await finance.createInvoice(
    owner,
    invoiceCreateSchema.parse({ customerId: cust.DSK!.id, orderIds: [overdueOrder.id] }),
    meta,
  );
  await finance.issueInvoice(owner, overdue.id, { issueDate: isoDate(daysAgo(40)) }, meta);
  await finance.recordPayment(
    owner,
    paymentCreateSchema.parse({
      customerId: cust.DSK!.id,
      amount: '50000',
      method: 'MOBILE_MONEY',
      reference: 'DEMO-MM-0001',
      receivedAt: daysAgo(20).toISOString(),
      idempotencyKey: 'demo-seed-payment-1',
      allocations: [{ invoiceId: overdue.id, amount: '50000' }],
    }),
    meta,
  );
  // A credit note on it: napkins returned torn, credited at the invoiced price.
  const napkins = (await finance.getInvoice(owner, overdue.id)).lines.at(-1)!;
  await creditNotes.issueCreditNote(
    owner,
    overdue.id,
    creditNoteCreateSchema.parse({
      issueDate: isoDate(daysAgo(30)),
      reason: 'Six napkins returned torn after washing (complaint agreed with the customer)',
      lines: [
        {
          description: napkins.description,
          quantity: '6',
          unit: napkins.unit === 'kg' ? 'kg' : 'pcs',
          unitPrice: napkins.unitPrice,
        },
      ],
    }),
    meta,
  );

  // 9. Delivered, invoiced and paid in full (completed when invoiced).
  o = await walk(
    await newOrder(
      'SHH',
      [
        ['WI', 'SHEET-K', 150],
        ['WI', 'PILLOW', 300],
        ['WI', 'TOWEL-B', 200],
      ],
      { received: true },
    ),
    toReady,
  );
  const paidOrder = await move(o, 'DELIVERED', sameCounts(o));
  const paid = await finance.createInvoice(
    owner,
    invoiceCreateSchema.parse({ customerId: cust.SHH!.id, orderIds: [paidOrder.id] }),
    meta,
  );
  const issued = await finance.issueInvoice(
    owner,
    paid.id,
    { issueDate: isoDate(daysAgo(10)) },
    meta,
  );
  await finance.recordPayment(
    owner,
    paymentCreateSchema.parse({
      customerId: cust.SHH!.id,
      amount: issued.total,
      method: 'BANK_TRANSFER',
      reference: 'DEMO-BANK-0001',
      receivedAt: daysAgo(3).toISOString(),
      idempotencyKey: 'demo-seed-payment-2',
      allocations: [{ invoiceId: paid.id, amount: issued.total }],
    }),
    meta,
  );

  // Quotations: a draft, one waiting for the customer's answer, and one the customer accepted.
  const line = (
    svc: string,
    cat: string,
    description: string,
    quantity: string,
    price: string,
  ) => ({
    serviceId: services[svc],
    linenCategoryId: categories[cat],
    description,
    quantity,
    unit: cat === 'MIXED' ? 'KG' : 'PIECE',
    unitPrice: price,
  });
  await quotations.createQuotation(
    owner,
    quotationInputSchema.parse({
      customerId: cust.PSS!.id,
      title: 'Spa towels and mats, collected twice a week',
      validUntil: isoDate(daysAgo(-30)),
      notes: 'Collection on Mondays and Thursdays. Prices include folding and bagging.',
      lines: [
        line('WF', 'TOWEL-B', 'Bath towel · Wash & fold', '320', '1000'),
        line('WF', 'TOWEL-P', 'Pool towel · Wash & fold', '160', '1200'),
        line('WF', 'BATHMAT', 'Bath mat · Wash & fold', '80', '650'),
      ],
    }),
    meta,
  );
  const tableLinen = await quotations.createQuotation(
    owner,
    quotationInputSchema.parse({
      customerId: cust.DSK!.id,
      title: 'Table linen for the restaurant, weekly',
      validUntil: isoDate(daysAgo(-21)),
      notes: 'Starched table cloths. Stains treated before washing at no extra charge.',
      lines: [
        line('WI', 'TABLE', 'Table cloth · Wash & iron', '60', '1700'),
        line('WI', 'NAPKIN', 'Napkin · Wash & iron', '400', '320'),
        {
          description: 'Monthly delivery charge',
          quantity: '1',
          unit: 'PIECE',
          unitPrice: '20000',
        },
      ],
    }),
    meta,
  );
  await quotations.sendQuotation(owner, tableLinen.id, meta);
  const villas = await quotations.createQuotation(
    owner,
    quotationInputSchema.parse({
      customerId: cust.KDV!.id,
      title: 'Villa linen by weight for the high season',
      validUntil: isoDate(daysAgo(-14)),
      lines: [line('WF', 'MIXED', 'Mixed linen (by weight) · Wash & fold', '600', '2200')],
    }),
    meta,
  );
  await quotations.sendQuotation(owner, villas.id, meta);
  await quotations.recordAcceptance(owner, villas.id, 'Accepted by phone with the manager', meta);

  // A monthly recurring invoice from the 1st of this month: its first period is billed on the
  // 1st of next month, so the seed itself bills nothing.
  const settings = await prisma.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
  await recurring.createRecurringInvoice(
    owner,
    recurringInvoiceInputSchema.parse({
      customerId: cust.KDV!.id,
      branchId: stoneTown.id,
      name: 'Villa linen rental and laundry, monthly',
      frequency: 'MONTHLY',
      startDate: `${localDate(new Date(), settings.timezone).slice(0, 7)}-01`,
      endDate: null,
      includeOrders: true,
      autoIssue: false,
      notes: 'Payment within 30 days by bank transfer.',
      lines: [
        {
          description: 'Linen rental (24 villa sets)',
          quantity: '24',
          unit: 'pcs',
          unitPrice: '15000',
        },
      ],
    }),
    meta,
  );

  console.log(
    '  demo operations data created (catalog, customers, orders, runs, invoices, payments, a credit note, quotations, a recurring invoice)',
  );
}
