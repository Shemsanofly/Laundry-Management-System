/**
 * Customer account statements: opening balance, dated entries with a running balance, closing
 * balance, voids as reversing entries (so a statement for an earlier period never changes), open
 * invoices with aging, currencies, the PDF, permissions, branch restrictions, the portal and other
 * workspaces. Balances elsewhere (customer page, list, portal) are in the customer's currency.
 */
import { Prisma } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  addDays,
  formatDateOnly,
  localDate,
  parseDateOnly,
  zonedMidnight,
} from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

const TZ = 'Africa/Dar_es_Salaam';
const today = localDate(new Date(), TZ);
const D = (days: number) => formatDateOnly(addDays(parseDateOnly(today), days));
/** An instant on a local calendar day: `hour` o'clock in the workspace timezone. */
const at = (days: number, hour: number) =>
  new Date(zonedMidnight(D(days), TZ).getTime() + hour * 3_600_000);

let tenantId: string;
let branchId: string;
let customerId: string;
let owner: Session;
let receptionist: Session;
let operator: Session;
let branchAccountant: Session;
let outsider: Session;
let portalUser: Session;
let otherPortalUser: Session;
let seq = 0;
const ids: Record<string, string> = {};

async function invoice(opts: {
  issued: number;
  due: number;
  total: string;
  currency?: string;
}): Promise<{ id: string; invoiceNumber: string }> {
  const total = new Prisma.Decimal(opts.total);
  const inv = await prisma.invoice.create({
    data: {
      tenantId,
      branchId,
      customerId,
      status: 'ISSUED',
      currency: opts.currency ?? 'TZS',
      invoiceNumber: `INV-ST-${++seq}-${Date.now()}`,
      subtotal: total,
      vatRatePct: new Prisma.Decimal(0),
      taxTotal: new Prisma.Decimal(0),
      total,
      issueDate: parseDateOnly(D(opts.issued)),
      dueDate: parseDateOnly(D(opts.due)),
      issuedAt: at(opts.issued, 9),
      lines: {
        create: {
          description: 'Bed sheets · Wash & iron',
          quantity: new Prisma.Decimal(10),
          unit: 'pcs',
          unitPrice: total.div(10),
          amount: total,
        },
      },
    },
  });
  return { id: inv.id, invoiceNumber: inv.invoiceNumber! };
}

async function pay(
  amount: string,
  day: number,
  allocations: { invoiceId: string; amount: string }[],
) {
  return expectStatus(
    await owner.auth(api().post('/api/v1/payments')).send({
      customerId,
      amount,
      method: 'BANK_TRANSFER',
      reference: `REF-${++seq}`,
      receivedAt: at(day, 10).toISOString(),
      idempotencyKey: `statement-${seq}-${Date.now()}`,
      allocations,
    }),
    201,
  );
}

const statement = (s: Session, query: Record<string, string> = {}, id = customerId) =>
  s.auth(api().get(`/api/v1/customers/${id}/statement`)).query(query);

/** The parts of a statement that describe its period (not today's open invoices). */
const periodPart = (st: Record<string, unknown>) => ({
  openingBalance: st.openingBalance,
  totalDebits: st.totalDebits,
  totalCredits: st.totalCredits,
  closingBalance: st.closingBalance,
  entries: st.entries,
});

let beforeVoids: Record<string, unknown>;

beforeAll(async () => {
  const t = await createTenant('statement');
  tenantId = t.tenant.id;
  branchId = t.branch.id;
  customerId = (
    await prisma.customer.create({
      data: { tenantId, code: 'ST1', name: 'Statement Hotel', tin: '123-456-789' },
    })
  ).id;
  owner = await login(t.slug, t.email);
  receptionist = await login(t.slug, (await createUser(tenantId, 'receptionist')).email);
  operator = await login(t.slug, (await createUser(tenantId, 'laundry_operator')).email);
  branchAccountant = await login(
    t.slug,
    (await createUser(tenantId, 'accountant', { branchIds: [branchId] })).email,
  );
  portalUser = await login(t.slug, (await createUser(tenantId, 'customer', { customerId })).email);
  otherPortalUser = await login(t.slug, (await createUser(tenantId, 'customer')).email);
  const other = await createTenant('statement-other');
  outsider = await login(other.slug, other.email);

  // Before the period: invoice 1 000, of which 400 paid.
  const inv1 = await invoice({ issued: -100, due: -70, total: '1000.00' });
  ids.inv1 = inv1.id;
  await pay('400.00', -95, [{ invoiceId: inv1.id, amount: '400.00' }]);

  // In the period.
  const inv2 = await invoice({ issued: -20, due: 10, total: '2000.00' });
  ids.inv2 = inv2.id;
  ids.inv2Number = inv2.invoiceNumber;
  const cn = expectStatus(
    await owner.auth(api().post(`/api/v1/invoices/${inv2.id}/credit-notes`)).send({
      issueDate: D(-15),
      reason: 'Two towels returned torn',
      lines: [{ description: 'Torn towels', quantity: '2', unit: 'pcs', unitPrice: '100' }],
    }),
    201,
  );
  ids.cn = cn.id;
  const p2 = await pay('500.00', -10, [{ invoiceId: inv2.id, amount: '500.00' }]);
  ids.p2 = p2.id;
  const inv3 = await invoice({ issued: -5, due: 25, total: '300.00' });
  ids.inv3 = inv3.id;
  const p3 = await pay('100.00', -2, []);
  ids.p3 = p3.id;
  await invoice({ issued: -3, due: 27, total: '50.00', currency: 'USD' });

  // A statement up to yesterday, taken before anything is voided.
  beforeVoids = expectStatus(await statement(owner, { from: D(-30), to: D(-1) }), 200);

  // Today: the payment of 500 and invoice 3 are voided.
  expectStatus(
    await owner
      .auth(api().post(`/api/v1/payments/${p2.id}/void`))
      .send({ reason: 'Bank transfer bounced' }),
    200,
  );
  expectStatus(
    await owner
      .auth(api().post(`/api/v1/invoices/${inv3.id}/void`))
      .send({ reason: 'Raised for the wrong customer' }),
    200,
  );
});

describe('statement figures', () => {
  it('lists the period with an opening balance, a running balance and reversing void entries', async () => {
    const st = expectStatus(await statement(owner, { from: D(-30), to: today }), 200);
    expect(st).toMatchObject({
      customer: { id: customerId, code: 'ST1', name: 'Statement Hotel', tin: '123-456-789' },
      currency: 'TZS',
      currencies: ['TZS', 'USD'],
      from: D(-30),
      to: today,
      openingBalance: '600.00',
      totalDebits: '2800.00',
      totalCredits: '1100.00',
      closingBalance: '2300.00',
    });
    expect(
      st.entries.map((e: Record<string, string>) => [e.date, e.type, e.debit, e.credit, e.balance]),
    ).toEqual([
      [D(-20), 'INVOICE', '2000.00', '0.00', '2600.00'],
      [D(-15), 'CREDIT_NOTE', '0.00', '200.00', '2400.00'],
      [D(-10), 'PAYMENT', '0.00', '500.00', '1900.00'],
      [D(-5), 'INVOICE', '300.00', '0.00', '2200.00'],
      [D(-2), 'PAYMENT', '0.00', '100.00', '2100.00'],
      [today, 'PAYMENT_VOID', '500.00', '0.00', '2600.00'],
      [today, 'INVOICE_VOID', '0.00', '300.00', '2300.00'],
    ]);
    expect(st.entries[0]).toMatchObject({ documentId: ids.inv2, dueDate: D(10) });
    expect(st.entries[1]).toMatchObject({
      documentId: ids.cn,
      number: expect.stringMatching(/^CN-/),
      relatedNumber: ids.inv2Number,
    });
    expect(st.entries[2]).toMatchObject({
      documentId: ids.p2,
      number: expect.stringMatching(/^RCT-/),
      method: 'BANK_TRANSFER',
      reference: expect.stringMatching(/^REF-/),
    });
  });

  it('closes at what is owed today: open invoices less unapplied credit, with aging', async () => {
    const st = expectStatus(await statement(owner), 200);
    expect(st.asOf).toBe(today);
    expect(st.openInvoices).toEqual([
      expect.objectContaining({ id: ids.inv1, balance: '600.00', daysOverdue: 70 }),
      expect.objectContaining({ id: ids.inv2, balance: '1800.00', daysOverdue: 0 }),
    ]);
    expect(st.aging).toEqual({
      current: '1800.00',
      days1to30: '0.00',
      days31to60: '0.00',
      days61to90: '600.00',
      over90: '0.00',
    });
    expect(st.unapplied).toBe('100.00');
    expect(st.closingBalance).toBe('2300.00');
    // The customer page, the customer list and the portal agree, in the customer's currency
    // only: the USD invoice is not added to TZS figures.
    const customer = expectStatus(
      await owner.auth(api().get(`/api/v1/customers/${customerId}`)),
      200,
    );
    expect(customer.balance).toMatchObject({ outstanding: '2400.00', unapplied: '100.00' });
    const list = expectStatus(
      await owner.auth(api().get('/api/v1/customers')).query({ search: 'ST1' }),
      200,
    );
    expect(list.data).toEqual([
      expect.objectContaining({ id: customerId, outstanding: '2400.00' }),
    ]);
    const portal = expectStatus(await portalUser.auth(api().get('/api/v1/portal/balance')), 200);
    expect(portal).toMatchObject({ currency: 'TZS', outstanding: '2400.00', unapplied: '100.00' });
  });

  it('never changes a statement for an earlier period when documents are voided later', async () => {
    const after = expectStatus(await statement(owner, { from: D(-30), to: D(-1) }), 200);
    expect(periodPart(after)).toEqual(periodPart(beforeVoids));
    expect(after.closingBalance).toBe('2100.00');
  });

  it('carries the closing balance of one period into the opening balance of the next', async () => {
    const first = expectStatus(await statement(owner, { from: D(-120), to: D(-13) }), 200);
    const second = expectStatus(await statement(owner, { from: D(-12), to: today }), 200);
    expect(first.openingBalance).toBe('0.00');
    expect(second.openingBalance).toBe(first.closingBalance);
    expect(second.openingBalance).toBe('2400.00');
    expect(second.closingBalance).toBe('2300.00');
  });

  it('keeps currencies apart', async () => {
    const usd = expectStatus(await statement(owner, { currency: 'USD' }), 200);
    expect(usd).toMatchObject({
      currency: 'USD',
      openingBalance: '0.00',
      closingBalance: '50.00',
      unapplied: '0.00',
    });
    expect(usd.entries).toHaveLength(1);
    expect(usd.openInvoices).toHaveLength(1);
  });

  it('defaults to three calendar months ending today', async () => {
    const st = expectStatus(await statement(owner), 200);
    const start = parseDateOnly(`${today.slice(0, 7)}-01`);
    start.setUTCMonth(start.getUTCMonth() - 2);
    expect(st.from).toBe(formatDateOnly(start));
    expect(st.to).toBe(today);
  });

  it('rejects periods that end in the future, run backwards or exceed five years', async () => {
    expectStatus(await statement(owner, { to: D(1) }), 422);
    expectStatus(await statement(owner, { from: D(-1), to: D(-2) }), 422);
    expectStatus(await statement(owner, { from: D(-2000), to: today }), 422);
    expectStatus(await statement(owner, { currency: 'EUR' }), 422);
  });

  it('renders a PDF', async () => {
    const res = await owner
      .auth(api().get(`/api/v1/customers/${customerId}/statement.pdf`))
      .query({ from: D(-30) })
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain(`statement-ST1-TZS-${today}.pdf`);
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((res.body as Buffer).toString('latin1').match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1);
  });
});

describe('statement access', () => {
  it('is open to users who see invoices and payments for every branch', async () => {
    expectStatus(await statement(receptionist), 200);
    expectStatus(await statement(operator), 403);
    const res = await statement(branchAccountant);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('STATEMENT_NEEDS_ALL_BRANCHES');
    expectStatus(
      await branchAccountant.auth(api().get(`/api/v1/customers/${customerId}/statement.pdf`)),
      403,
    );
  });

  it('hides customers of other workspaces', async () => {
    expectStatus(await statement(outsider), 404);
    expectStatus(
      await outsider.auth(api().get(`/api/v1/customers/${customerId}/statement.pdf`)),
      404,
    );
  });

  it('gives portal users their own statement only', async () => {
    const own = expectStatus(
      await portalUser
        .auth(api().get('/api/v1/portal/statement'))
        .query({ from: D(-30), customerId: 'ignored' }),
      200,
    );
    expect(own).toMatchObject({ customer: { id: customerId }, closingBalance: '2300.00' });

    const other = expectStatus(
      await otherPortalUser.auth(api().get('/api/v1/portal/statement')).query({ from: D(-30) }),
      200,
    );
    expect(other.customer.id).not.toBe(customerId);
    expect(other).toMatchObject({ entries: [], closingBalance: '0.00', openInvoices: [] });

    const pdf = await portalUser.auth(api().get('/api/v1/portal/statement.pdf'));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');

    // Portal accounts cannot reach the back-office endpoint, and staff cannot use the portal one.
    expect((await statement(portalUser)).status).toBe(403);
    expect((await owner.auth(api().get('/api/v1/portal/statement'))).status).toBe(403);
  });
});
