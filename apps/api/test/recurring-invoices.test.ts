/**
 * Recurring invoices: period dates, billing a period (fixed charges and delivered orders),
 * skipped and caught-up periods, automatic issuing, a period billed once under races, failures
 * that are retried without moving on, pausing, resuming, ending, the end date, what can change
 * once billing has started, permissions, branch restrictions and other workspaces.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import {
  billDuePeriods,
  period,
  runRecurringInvoices,
} from '../src/modules/finance/recurring-invoices.service.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

const TZ = 'Africa/Dar_es_Salaam';
const today = localDate(new Date(), TZ);
const D = (days: number) => formatDateOnly(addDays(parseDateOnly(today), days));
const at = (days: number) => new Date(`${D(days)}T09:00:00.000Z`);

let tenantId: string;
let branchId: string;
let otherBranchId: string;
let customerId: string;
let otherCustomerId: string;
let inactiveCustomerId: string;
let serviceId: string;
let towelId: string;
let sheetId: string;
let owner: Session;
let ownerUserId: string;
let accountant: Session;
let accountantUserId: string;
let manager: Session;
let otherBranchManager: Session;
let receptionist: Session;
let outsider: Session;
let portalUser: Session;
let orderSeq = 0;

const body = (overrides: Record<string, unknown> = {}) => ({
  customerId,
  branchId,
  name: 'Monthly linen service',
  frequency: 'MONTHLY',
  startDate: D(-40),
  endDate: null,
  includeOrders: true,
  autoIssue: false,
  notes: 'Per contract HTL-2026',
  lines: [
    { description: 'Collection and delivery', quantity: '2', unit: 'pcs', unitPrice: '50000' },
  ],
  ...overrides,
});

const create = async (s: Session = accountant, overrides: Record<string, unknown> = {}) =>
  expectStatus(await s.auth(api().post('/api/v1/recurring-invoices')).send(body(overrides)), 201);
const get = (s: Session, id: string) => s.auth(api().get(`/api/v1/recurring-invoices/${id}`));
const act = (s: Session, id: string, action: 'pause' | 'resume' | 'end' | 'run') =>
  s.auth(api().post(`/api/v1/recurring-invoices/${id}/${action}`));
const schedule = (id: string) => prisma.recurringInvoice.findUniqueOrThrow({ where: { id } });
const runsOf = (id: string) =>
  prisma.recurringInvoiceRun.findMany({
    where: { recurringInvoiceId: id },
    orderBy: { periodStart: 'asc' },
  });

/** A delivered order of 10 towels at 1 000 (or a per-kg one, weighed or not). */
async function deliveredOrder(
  opts: {
    deliveredDaysAgo?: number;
    customer?: string;
    branch?: string;
    kg?: 'weighed' | 'unweighed';
  } = {},
) {
  const order = await prisma.laundryOrder.create({
    data: {
      tenantId,
      branchId: opts.branch ?? branchId,
      customerId: opts.customer ?? customerId,
      orderNumber: `RI-${++orderSeq}-${Date.now()}`,
      currency: 'TZS',
      status: 'DELIVERED',
      deliveredAt: at(-(opts.deliveredDaysAgo ?? 20)),
      subtotal: 10000,
    },
  });
  await prisma.orderItem.create({
    data: {
      tenantId,
      orderId: order.id,
      serviceId,
      linenCategoryId: opts.kg ? sheetId : towelId,
      unit: opts.kg ? 'KG' : 'PIECE',
      unitPrice: 1000,
      qtyExpected: 10,
      qtyReceived: 10,
      qtyDelivered: 10,
      weightKg: opts.kg === 'weighed' ? 10 : null,
      lineTotal: 10000,
    },
  });
  return order;
}

beforeAll(async () => {
  const t = await createTenant('recur');
  tenantId = t.tenant.id;
  branchId = t.branch.id;
  ownerUserId = t.owner.id;
  await prisma.tenantSettings.update({ where: { tenantId }, data: { vatEnabled: true } });
  otherBranchId = (await prisma.branch.create({ data: { tenantId, code: 'OTH', name: 'Other' } }))
    .id;
  customerId = (
    await prisma.customer.create({ data: { tenantId, code: 'RC1', name: 'Recurring Hotel' } })
  ).id;
  otherCustomerId = (
    await prisma.customer.create({ data: { tenantId, code: 'RC2', name: 'Other Lodge' } })
  ).id;
  inactiveCustomerId = (
    await prisma.customer.create({
      data: { tenantId, code: 'RC3', name: 'Closed Inn', isActive: false },
    })
  ).id;
  serviceId = (await prisma.service.create({ data: { tenantId, code: 'WI', name: 'Wash & iron' } }))
    .id;
  towelId = (
    await prisma.linenCategory.create({ data: { tenantId, code: 'BT', name: 'Bath towel' } })
  ).id;
  sheetId = (
    await prisma.linenCategory.create({
      data: { tenantId, code: 'BS', name: 'Bed sheet', defaultUnit: 'KG' },
    })
  ).id;
  owner = await login(t.slug, t.email);
  const acc = await createUser(tenantId, 'accountant');
  accountantUserId = acc.id;
  accountant = await login(t.slug, acc.email);
  manager = await login(t.slug, (await createUser(tenantId, 'branch_manager')).email);
  otherBranchManager = await login(
    t.slug,
    (await createUser(tenantId, 'branch_manager', { branchIds: [otherBranchId] })).email,
  );
  receptionist = await login(t.slug, (await createUser(tenantId, 'receptionist')).email);
  portalUser = await login(t.slug, (await createUser(tenantId, 'customer', { customerId })).email);
  const other = await createTenant('recur-other');
  outsider = await login(other.slug, other.email);
});

describe('periods', () => {
  const d = parseDateOnly;
  const f = (p: ReturnType<typeof period>) => [p.start, p.end, p.runDate].map(formatDateOnly);

  it('keeps the start day each month, clamped to short months', () => {
    expect(f(period(d('2026-01-31'), 'MONTHLY', 0))).toEqual([
      '2026-01-31',
      '2026-02-27',
      '2026-02-28',
    ]);
    expect(f(period(d('2026-01-31'), 'MONTHLY', 1))).toEqual([
      '2026-02-28',
      '2026-03-30',
      '2026-03-31',
    ]);
    expect(f(period(d('2028-01-31'), 'MONTHLY', 1))[0]).toBe('2028-02-29');
    expect(f(period(d('2026-12-01'), 'MONTHLY', 0))).toEqual([
      '2026-12-01',
      '2026-12-31',
      '2027-01-01',
    ]);
  });

  it('counts weeks and quarters from the start date', () => {
    expect(f(period(d('2026-12-14'), 'WEEKLY', 2))).toEqual([
      '2026-12-28',
      '2027-01-03',
      '2027-01-04',
    ]);
    expect(f(period(d('2026-11-30'), 'QUARTERLY', 1))).toEqual([
      '2027-02-28',
      '2027-05-29',
      '2027-05-30',
    ]);
  });
});

describe('schedules', () => {
  it('creates a schedule that runs as its creator and shows the next period', async () => {
    const r = await create(accountant, { endDate: D(400) });
    const first = period(parseDateOnly(D(-40)), 'MONTHLY', 0);
    expect(r).toMatchObject({
      name: 'Monthly linen service',
      customer: { id: customerId, code: 'RC1' },
      branch: { id: branchId },
      currency: 'TZS',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      startDate: D(-40),
      endDate: D(400),
      includeOrders: true,
      autoIssue: false,
      fixedSubtotal: '100000.00',
      nextPeriod: {
        start: D(-40),
        end: formatDateOnly(first.end),
        runDate: formatDateOnly(first.runDate),
      },
      lastRun: null,
      notes: 'Per contract HTL-2026',
      actingUser: { id: accountantUserId },
      started: false,
      runs: [],
    });
    expect(r.lines).toEqual([
      expect.objectContaining({
        description: 'Collection and delivery',
        quantity: '2.000',
        unit: 'pcs',
        unitPrice: '50000.00',
        amount: '100000.00',
      }),
    ]);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId, action: 'recurring_invoice.created', entityId: r.id },
    });
    expect(audit?.changes).toMatchObject({ frequency: 'MONTHLY', lines: 1 });
  });

  it('refuses schedules with nothing to bill, old or inverted dates and inactive customers', async () => {
    const post = (o: Record<string, unknown>) =>
      accountant.auth(api().post('/api/v1/recurring-invoices')).send(body(o));
    expectStatus(await post({ includeOrders: false, lines: [] }), 422);
    expectStatus(await post({ startDate: D(-93) }), 422);
    expectStatus(await post({ endDate: D(-41) }), 422);
    expectStatus(await post({ customerId: inactiveCustomerId }), 422);
    expectStatus(await post({ frequency: 'DAILY' }), 422);
    expectStatus(await post({ lines: [{ ...body().lines[0], unitPrice: '0' }] }), 422);
  });

  it('lists schedules with search and status filters', async () => {
    const r = await create(accountant, { name: 'Searchable weekly towels', frequency: 'WEEKLY' });
    const res = await accountant.auth(
      api().get('/api/v1/recurring-invoices?search=searchable&status=ACTIVE'),
    );
    expectStatus(res, 200);
    expect(res.body.data.map((s: { id: string }) => s.id)).toEqual([r.id]);
    const paused = await accountant.auth(api().get('/api/v1/recurring-invoices?status=PAUSED'));
    expect(paused.body.data.find((s: { id: string }) => s.id === r.id)).toBeUndefined();
  });
});

describe('billing a period', () => {
  it('drafts one invoice with the fixed charges and the orders delivered in the period', async () => {
    const r = await create(accountant);
    const p0 = period(parseDateOnly(D(-40)), 'MONTHLY', 0);
    const inPeriod = await deliveredOrder({ deliveredDaysAgo: 20 });
    const afterPeriod = await deliveredOrder({ deliveredDaysAgo: 2 });
    const unweighed = await deliveredOrder({ deliveredDaysAgo: 25, kg: 'unweighed' });
    const otherCustomer = await deliveredOrder({ deliveredDaysAgo: 20, customer: otherCustomerId });
    const otherBranch = await deliveredOrder({ deliveredDaysAgo: 20, branch: otherBranchId });

    const res = await act(accountant, r.id, 'run');
    expectStatus(res, 200);
    const label = `${formatDateOnly(p0.start)} – ${formatDateOnly(p0.end)}`;
    expect(res.body).toMatchObject({
      started: true,
      nextPeriod: { start: formatDateOnly(p0.runDate) },
      lastRun: { status: 'CREATED' },
    });
    const [run] = res.body.runs;
    expect(run).toMatchObject({
      periodStart: formatDateOnly(p0.start),
      periodEnd: formatDateOnly(p0.end),
      status: 'CREATED',
      orders: 1,
      // 10 000 + 100 000 = 110 000; VAT 18% = 19 800.
      invoice: { invoiceNumber: null, status: 'DRAFT', total: '129800.00' },
      message: '1 delivered order(s) left out until their per-kg items are weighed',
    });

    const inv = await accountant.auth(api().get(`/api/v1/invoices/${run.invoice.id}`));
    expectStatus(inv, 200);
    expect(inv.body).toMatchObject({
      status: 'DRAFT',
      customer: { id: customerId },
      subtotal: '110000.00',
      notes: `Billing period ${label}\nPer contract HTL-2026`,
      recurring: {
        id: r.id,
        name: 'Monthly linen service',
        periodStart: formatDateOnly(p0.start),
        periodEnd: formatDateOnly(p0.end),
      },
    });
    expect(inv.body.lines.map((l: { description: string }) => l.description)).toContain(
      `Collection and delivery (${label})`,
    );
    const linked = await prisma.laundryOrder.findMany({
      where: {
        id: { in: [inPeriod, afterPeriod, unweighed, otherCustomer, otherBranch].map((o) => o.id) },
      },
      select: { id: true, invoiceId: true },
    });
    expect(linked.filter((o) => o.invoiceId).map((o) => o.id)).toEqual([inPeriod.id]);

    const invoiceAudit = await prisma.auditLog.findFirst({
      where: { tenantId, action: 'invoice.created', entityId: run.invoice.id },
    });
    expect(invoiceAudit).toMatchObject({
      actorUserId: accountantUserId,
      userAgent: 'linenflow-recurring-invoices',
    });
    expect(invoiceAudit?.changes).toMatchObject({ recurringInvoiceId: r.id, period: label });
    const note = await prisma.notification.findFirst({
      where: { tenantId, userId: ownerUserId, type: 'recurring_invoice.drafted' },
      orderBy: { createdAt: 'desc' },
    });
    expect(note?.link).toBe(`/invoices/${run.invoice.id}`);

    // Billing again does nothing: the next period has not ended.
    expectStatus(await act(accountant, r.id, 'run'), 200);
    expect(await runsOf(r.id)).toHaveLength(1);
    expect(await prisma.invoice.count({ where: { customerId, notes: { contains: label } } })).toBe(
      1,
    );
  });

  it('records a skipped period when there is nothing to bill', async () => {
    const r = await create(accountant, { customerId: otherCustomerId, lines: [] });
    await prisma.laundryOrder.updateMany({
      where: { customerId: otherCustomerId, invoiceId: null },
      data: { status: 'CANCELLED' },
    });
    const summary = await billDuePeriods(tenantId, r.id);
    expect(summary).toEqual({ created: 0, issued: 0, skipped: 1, failed: 0 });
    const [run] = await runsOf(r.id);
    expect(run).toMatchObject({
      status: 'SKIPPED',
      invoiceId: null,
      message: 'No delivered orders to bill in this period',
    });
    expect((await schedule(r.id)).periodIndex).toBe(1);
  });

  it('catches up on every period that ended, oldest first', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC4', name: 'Catch-up' } });
    const r = await create(owner, {
      customerId: c.id,
      frequency: 'WEEKLY',
      startDate: D(-92),
      lines: [],
    });
    const order = await deliveredOrder({ customer: c.id, deliveredDaysAgo: 50 });
    const summary = await billDuePeriods(tenantId, r.id);
    // Weeks starting D(-92) … D(-8) have ended: 13 periods, one with an order.
    expect(summary).toEqual({ created: 1, issued: 0, skipped: 12, failed: 0 });
    const runs = await runsOf(r.id);
    expect(runs).toHaveLength(13);
    const billed = runs.filter((x) => x.status === 'CREATED');
    expect(billed).toHaveLength(1);
    expect(formatDateOnly(billed[0]!.periodStart) <= D(-50)).toBe(true);
    expect(formatDateOnly(billed[0]!.periodEnd) >= D(-50)).toBe(true);
    expect(
      (await prisma.laundryOrder.findUniqueOrThrow({ where: { id: order.id } })).invoiceId,
    ).toBe(billed[0]!.invoiceId);
    expect(await schedule(r.id)).toMatchObject({
      periodIndex: 13,
      nextRunDate: parseDateOnly(D(-92 + 7 * 14)),
    });
  });

  it('bills a period once when runs race for it', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC5', name: 'Race' } });
    const r = await create(owner, { customerId: c.id });
    const results = await Promise.all(
      Array.from({ length: 4 }, () => billDuePeriods(tenantId, r.id)),
    );
    expect(results.reduce((n, s) => n + s.created, 0)).toBe(1);
    expect(results.reduce((n, s) => n + s.failed, 0)).toBe(0);
    expect(await prisma.invoice.count({ where: { tenantId, customerId: c.id } })).toBe(1);
    expect(await runsOf(r.id)).toHaveLength(1);
    expect((await schedule(r.id)).periodIndex).toBe(1);
  });

  it('issues the invoice at once when asked to', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC6', name: 'Auto' } });
    const r = await create(owner, { customerId: c.id, autoIssue: true });
    expect(await billDuePeriods(tenantId, r.id)).toMatchObject({ created: 1, issued: 1 });
    const [run] = await runsOf(r.id);
    expect(run!.status).toBe('ISSUED');
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: run!.invoiceId! } });
    expect(inv.status).toBe('ISSUED');
    expect(inv.invoiceNumber).toMatch(/^INV-/);
  });

  it('is run by the job for every schedule whose billing day has come', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC7', name: 'Job' } });
    const r = await create(owner, { customerId: c.id });
    const summary = await runRecurringInvoices();
    expect(summary.created).toBeGreaterThanOrEqual(1);
    expect(await runsOf(r.id)).toEqual([expect.objectContaining({ status: 'CREATED' })]);
  });

  it('ends the schedule after the last period that starts by the end date', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC8', name: 'Ending' } });
    const r = await create(owner, { customerId: c.id, endDate: D(-30) });
    await billDuePeriods(tenantId, r.id);
    expect(await runsOf(r.id)).toHaveLength(1);
    const res = await get(owner, r.id);
    expect(res.body).toMatchObject({ status: 'ENDED', nextPeriod: null });
  });
});

describe('failures', () => {
  it('records a failed period, tells people once, retries it and bills it once fixed', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC9', name: 'Failing' } });
    const leaver = await createUser(tenantId, 'accountant');
    const leaverSession = await login(
      (await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).slug,
      leaver.email,
    );
    const r = await create(leaverSession, { customerId: c.id });
    await prisma.user.update({ where: { id: leaver.id }, data: { status: 'DISABLED' } });

    expect(await billDuePeriods(tenantId, r.id)).toMatchObject({ created: 0, failed: 1 });
    expect(await billDuePeriods(tenantId, r.id)).toMatchObject({ created: 0, failed: 1 });
    const [failed] = await runsOf(r.id);
    expect(failed).toMatchObject({ status: 'FAILED', invoiceId: null });
    expect(failed!.message).toMatch(/can no longer sign in/);
    expect((await schedule(r.id)).periodIndex).toBe(0);
    const notes = await prisma.notification.findMany({
      where: { tenantId, type: 'recurring_invoice.failed', link: `/recurring-invoices/${r.id}` },
    });
    expect(notes.map((n) => n.userId)).toContain(ownerUserId);
    expect(notes.filter((n) => n.userId === ownerUserId)).toHaveLength(1);

    // Saving the schedule makes the editor the person it runs as.
    const saved = await owner
      .auth(api().put(`/api/v1/recurring-invoices/${r.id}`))
      .send(body({ customerId: c.id }));
    expectStatus(saved, 200);
    expect(saved.body.actingUser.id).toBe(ownerUserId);
    expect(await billDuePeriods(tenantId, r.id)).toMatchObject({ created: 1, failed: 0 });
    const runs = await runsOf(r.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'CREATED', message: null });
    expect(runs[0]!.invoiceId).not.toBeNull();
  });

  it('fails a period while the customer is inactive', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC10', name: 'Paused Co' } });
    const r = await create(owner, { customerId: c.id });
    await prisma.customer.update({ where: { id: c.id }, data: { isActive: false } });
    expect(await billDuePeriods(tenantId, r.id)).toMatchObject({ failed: 1 });
    expect((await runsOf(r.id))[0]).toMatchObject({
      status: 'FAILED',
      message: 'This customer is inactive',
    });
  });
});

describe('pausing, resuming and ending', () => {
  it('does not bill a paused schedule and skips the periods that ended meanwhile', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC11', name: 'Pause' } });
    const r = await create(accountant, { customerId: c.id });
    expectStatus(await act(accountant, r.id, 'pause'), 200);
    expectStatus(await act(accountant, r.id, 'pause'), 409);
    expectStatus(await act(accountant, r.id, 'run'), 409);
    expect(await billDuePeriods(tenantId, r.id)).toMatchObject({ created: 0, skipped: 0 });

    const res = await act(owner, r.id, 'resume');
    expectStatus(res, 200);
    expect(res.body).toMatchObject({
      status: 'ACTIVE',
      actingUser: { id: ownerUserId },
      nextPeriod: { start: formatDateOnly(period(parseDateOnly(D(-40)), 'MONTHLY', 1).start) },
    });
    expect((await schedule(r.id)).periodIndex).toBe(1);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId, action: 'recurring_invoice.resumed', entityId: r.id },
    });
    expect(audit?.changes).toMatchObject({ periodsSkipped: 1 });
    expectStatus(await act(owner, r.id, 'resume'), 409);
  });

  it('ends a schedule for good', async () => {
    const r = await create(accountant);
    const res = await act(accountant, r.id, 'end');
    expectStatus(res, 200);
    expect(res.body).toMatchObject({ status: 'ENDED', nextPeriod: null });
    expectStatus(await act(accountant, r.id, 'end'), 409);
    expectStatus(await act(accountant, r.id, 'resume'), 409);
    const put = await accountant.auth(api().put(`/api/v1/recurring-invoices/${r.id}`)).send(body());
    expect(expectStatus(put, 409).error.code).toBe('RECURRING_ENDED');
  });

  it('keeps the customer, frequency and start date once a period has been billed', async () => {
    const c = await prisma.customer.create({ data: { tenantId, code: 'RC12', name: 'Locked' } });
    const r = await create(accountant, { customerId: c.id });
    const put = (o: Record<string, unknown>) =>
      accountant
        .auth(api().put(`/api/v1/recurring-invoices/${r.id}`))
        .send(body({ customerId: c.id, ...o }));

    // Before billing, anything may change.
    expectStatus(await put({ startDate: D(-35) }), 200);
    expectStatus(await put({ startDate: D(-40) }), 200);
    await billDuePeriods(tenantId, r.id);

    expect(expectStatus(await put({ frequency: 'WEEKLY' }), 409).error.code).toBe(
      'RECURRING_STARTED',
    );
    expect(expectStatus(await put({ startDate: D(-39) }), 409).error.code).toBe(
      'RECURRING_STARTED',
    );
    expect(expectStatus(await put({ customerId }), 409).error.code).toBe('RECURRING_STARTED');
    const ok = await put({
      name: 'Renamed service',
      lines: [{ description: 'Ironing only', quantity: '1', unit: 'pcs', unitPrice: '25000' }],
    });
    expectStatus(ok, 200);
    expect(ok.body).toMatchObject({ name: 'Renamed service', fixedSubtotal: '25000.00' });
    expect((await schedule(r.id)).periodIndex).toBe(1);
  });
});

describe('permissions and isolation', () => {
  it('needs permission to issue invoices to issue them automatically', async () => {
    const res = await manager.auth(api().post('/api/v1/recurring-invoices')).send(body());
    expectStatus(res, 201);
    expectStatus(
      await manager.auth(api().post('/api/v1/recurring-invoices')).send(body({ autoIssue: true })),
      403,
    );
    const auto = await create(owner, { autoIssue: true });
    expectStatus(await act(owner, auto.id, 'pause'), 200);
    expectStatus(await act(manager, auto.id, 'resume'), 403);
  });

  it('lets people who can view invoices read schedules but not change them', async () => {
    const r = await create(accountant);
    expectStatus(await get(receptionist, r.id), 200);
    expectStatus(await receptionist.auth(api().get('/api/v1/recurring-invoices')), 200);
    expectStatus(
      await receptionist.auth(api().post('/api/v1/recurring-invoices')).send(body()),
      403,
    );
    for (const a of ['pause', 'end', 'run'] as const) {
      expectStatus(await act(receptionist, r.id, a), 403);
    }
    expectStatus(await portalUser.auth(api().get('/api/v1/recurring-invoices')), 403);
    expectStatus(await get(portalUser, r.id), 403);
  });

  it('keeps schedules to the branches a person works at', async () => {
    const r = await create(accountant);
    expectStatus(await get(otherBranchManager, r.id), 404);
    expectStatus(await act(otherBranchManager, r.id, 'pause'), 404);
    const list = await otherBranchManager.auth(api().get('/api/v1/recurring-invoices'));
    expect(list.body.data.find((s: { id: string }) => s.id === r.id)).toBeUndefined();
    expectStatus(
      await otherBranchManager.auth(api().post('/api/v1/recurring-invoices')).send(body()),
      422,
    );
    expectStatus(
      await otherBranchManager
        .auth(api().post('/api/v1/recurring-invoices'))
        .send(body({ branchId: otherBranchId })),
      201,
    );
  });

  it('hides schedules from other workspaces and refuses their customers', async () => {
    const r = await create(accountant);
    expectStatus(await get(outsider, r.id), 404);
    for (const a of ['pause', 'resume', 'end', 'run'] as const) {
      expectStatus(await act(outsider, r.id, a), 404);
    }
    expectStatus(
      await outsider.auth(api().put(`/api/v1/recurring-invoices/${r.id}`)).send(body()),
      404,
    );
    const list = await outsider.auth(api().get('/api/v1/recurring-invoices'));
    expect(list.body.data).toEqual([]);
    expect((await schedule(r.id)).status).toBe('ACTIVE');
  });
});
