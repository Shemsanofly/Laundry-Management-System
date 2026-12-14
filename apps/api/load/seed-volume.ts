/**
 * LOAD-TEST DATA ONLY. Fills a throw-away database with production-like volume so that list
 * pages, searches, reports and the dashboard can be measured (see load/README.md).
 *
 * Refuses to run unless the database name ends in `_load` and NODE_ENV is not production.
 * Generated names are obviously synthetic ("Load Hotel 0042").
 *
 *   DATABASE_URL=postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_load \
 *     pnpm --filter @linenflow/api exec tsx load/seed-volume.ts --tenants 10 --orders 20000
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { Prisma, PrismaClient, type OrderStatus } from '@prisma/client';
import { seedDefaultPlans } from '../src/lib/default-plans.js';
import { syncPermissionCatalog } from '../src/lib/permission-sync.js';
import { provisionTenant } from '../src/modules/tenant/provisioning.js';
import { LOAD_PASSWORD_VALUE } from './password.js';

const LOAD_PASSWORD = LOAD_PASSWORD_VALUE;

const url = process.env.DATABASE_URL ?? '';
const dbName = url.split('/').pop()?.split('?')[0] ?? '';
if (!dbName.endsWith('_load') || process.env.NODE_ENV === 'production') {
  console.error('Refusing to run: DATABASE_URL must point at a database whose name ends in _load.');
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    tenants: { type: 'string', default: '10' },
    orders: { type: 'string', default: '20000' },
    customers: { type: 'string', default: '300' },
    audit: { type: 'string', default: '50000' },
  },
});
const TENANTS = Number(values.tenants);
const ORDERS = Number(values.orders);
const CUSTOMERS = Number(values.customers);
const AUDIT = Number(values.audit);
const CHUNK = 2000;
const DAY = 86_400_000;

const prisma = new PrismaClient();
const id = () => `ld${randomBytes(11).toString('hex')}`;
const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)]!;

const FINISHED: OrderStatus[] = ['DELIVERED', 'COMPLETED'];
const ACTIVE: OrderStatus[] = [
  'SCHEDULED_COLLECTION',
  'RECEIVED',
  'WASHING',
  'DRYING',
  'IRONING',
  'QUALITY_CONTROL',
  'PACKING',
  'READY_FOR_DELIVERY',
  'OUT_FOR_DELIVERY',
];

async function inChunks<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

async function seedTenant(n: number) {
  const slug = `load-${String(n).padStart(3, '0')}`;
  if (await prisma.tenant.findUnique({ where: { slug } })) {
    console.log(`  ${slug} exists, skipping`);
    return;
  }
  const { tenant, owner, branch } = await provisionTenant({
    name: `Load Laundry ${n}`,
    slug,
    owner: { name: 'Load Owner', email: `owner@${slug}.test`, password: LOAD_PASSWORD },
    planCode: 'enterprise',
    trialDays: 30,
  });
  const tenantId = tenant.id;

  const services = [
    { id: id(), tenantId, code: 'WI', name: 'Wash & iron' },
    { id: id(), tenantId, code: 'WF', name: 'Wash & fold' },
  ];
  const categories = ['SHEET', 'TOWEL', 'PILLOW', 'DUVET', 'NAPKIN'].map((code) => ({
    id: id(),
    tenantId,
    code,
    name: code.toLowerCase(),
  }));
  await prisma.service.createMany({ data: services });
  await prisma.linenCategory.createMany({ data: categories });

  const customers = Array.from({ length: CUSTOMERS }, (_, i) => ({
    id: id(),
    tenantId,
    code: `L${String(i).padStart(4, '0')}`,
    name: `Load Hotel ${String(i).padStart(4, '0')}`,
    city: pick(['Zanzibar City', 'Nungwi', 'Paje', 'Dar es Salaam', 'Arusha']),
  }));
  await inChunks(customers, (c) => prisma.customer.createMany({ data: c }));

  const now = Date.now();
  const orders: Prisma.LaundryOrderCreateManyInput[] = [];
  const items: Prisma.OrderItemCreateManyInput[] = [];
  const history: Prisma.OrderStatusHistoryCreateManyInput[] = [];
  const invoices: Prisma.InvoiceCreateManyInput[] = [];
  let invoiceSeq = 0;
  for (let i = 0; i < ORDERS; i++) {
    const createdAt = new Date(now - Math.random() * 365 * DAY);
    const finished = now - createdAt.getTime() > 7 * DAY;
    const status = finished ? pick(FINISHED) : pick(ACTIVE);
    const customer = pick(customers);
    const orderId = id();
    let subtotal = new Prisma.Decimal(0);
    for (let k = 0; k < 3; k++) {
      const qty = 10 + Math.floor(Math.random() * 90);
      const unitPrice = new Prisma.Decimal(500 + 100 * k);
      const lineTotal = unitPrice.mul(qty);
      subtotal = subtotal.add(lineTotal);
      items.push({
        id: id(),
        tenantId,
        orderId,
        serviceId: services[k % 2]!.id,
        linenCategoryId: categories[k]!.id,
        unit: 'PIECE',
        unitPrice,
        qtyExpected: qty,
        qtyReceived: qty,
        qtyDelivered: finished ? qty : null,
        lineTotal,
        sortOrder: k,
      });
    }
    let invoiceId: string | null = null;
    if (finished && i % 5 === 0) {
      invoiceId = id();
      invoiceSeq++;
      const paid = Math.random() < 0.7;
      invoices.push({
        id: invoiceId,
        tenantId,
        branchId: branch.id,
        invoiceNumber: `LD-INV-${invoiceSeq}`,
        customerId: customer.id,
        status: paid ? 'PAID' : 'ISSUED',
        currency: 'TZS',
        issueDate: createdAt,
        dueDate: new Date(createdAt.getTime() + 30 * DAY),
        subtotal,
        total: subtotal,
        amountPaid: paid ? subtotal : new Prisma.Decimal(0),
        issuedAt: createdAt,
        createdAt,
      });
    }
    orders.push({
      id: orderId,
      tenantId,
      branchId: branch.id,
      orderNumber: `LD-${String(i).padStart(6, '0')}`,
      customerId: customer.id,
      currency: 'TZS',
      status,
      dueAt: new Date(createdAt.getTime() + 2 * DAY),
      receivedAt: createdAt,
      deliveredAt: finished ? new Date(createdAt.getTime() + 2 * DAY) : null,
      subtotal,
      invoiceId,
      createdById: owner.id,
      createdAt,
    });
    history.push({ tenantId, orderId, toStatus: status, actorUserId: owner.id, createdAt });
  }
  await inChunks(invoices, (c) => prisma.invoice.createMany({ data: c }));
  await inChunks(orders, (c) => prisma.laundryOrder.createMany({ data: c }));
  await inChunks(items, (c) => prisma.orderItem.createMany({ data: c }));
  await inChunks(history, (c) => prisma.orderStatusHistory.createMany({ data: c }));

  const audit: Prisma.AuditLogCreateManyInput[] = Array.from({ length: AUDIT }, () => ({
    tenantId,
    actorType: 'USER',
    actorUserId: owner.id,
    action: pick(['order.created', 'order.status_changed', 'invoice.issued', 'customer.updated']),
    entityType: 'order',
    entityId: pick(orders).id,
    createdAt: new Date(now - Math.random() * 365 * DAY),
  }));
  await inChunks(audit, (c) => prisma.auditLog.createMany({ data: c }));
  console.log(`  ${slug}: ${CUSTOMERS} customers, ${ORDERS} orders, ${invoices.length} invoices`);
}

async function main() {
  console.log(`Seeding load data into ${dbName}…`);
  await syncPermissionCatalog();
  await seedDefaultPlans(prisma);
  for (let n = 1; n <= TENANTS; n++) await seedTenant(n);
  await prisma.$executeRawUnsafe('ANALYZE');
  console.log(`Done. Sign in as owner@load-001.test … with password ${LOAD_PASSWORD}`);
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
