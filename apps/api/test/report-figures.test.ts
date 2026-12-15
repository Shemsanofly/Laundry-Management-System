/**
 * The dashboard's finance figures and the sales and aging reports are aggregated in the database.
 * These checks pin the exact figures for a known set of invoices: mixed currencies, partial
 * payments, drafts and voids left out, aging buckets, and branch restrictions.
 */
import { Prisma } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { createOrder, expectStatus, seedOps } from './ops-fixtures.js';

const TZ = 'Africa/Dar_es_Salaam';
const today = localDate(new Date(), TZ);
const day = (offset: number) => addDays(parseDateOnly(today), offset);
const yearAgo = formatDateOnly(day(-365));

let owner: Session;
let restricted: Session;

beforeAll(async () => {
  const t = await createTenant('figures');
  const tenantId = t.tenant.id;
  const other = await prisma.branch.create({ data: { tenantId, code: 'OTH', name: 'Other' } });
  const [a, b] = await Promise.all(
    ['FA', 'FB'].map((code) =>
      prisma.customer.create({ data: { tenantId, code, name: `Customer ${code}` } }),
    ),
  );
  let n = 0;
  const invoice = (
    customerId: string,
    branchId: string,
    status: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'DRAFT' | 'VOID',
    currency: string,
    total: string,
    paid: string,
    issued: number,
    due: number,
  ) =>
    prisma.invoice.create({
      data: {
        tenantId,
        branchId,
        customerId,
        status,
        currency,
        invoiceNumber: status === 'DRAFT' ? null : `FIG-${++n}`,
        total: new Prisma.Decimal(total),
        subtotal: new Prisma.Decimal(total),
        amountPaid: new Prisma.Decimal(paid),
        issueDate: day(issued),
        dueDate: day(due),
      },
    });
  await invoice(a!.id, t.branch.id, 'ISSUED', 'TZS', '1000.00', '0.00', 0, 10); // current
  await invoice(a!.id, t.branch.id, 'PARTIALLY_PAID', 'TZS', '500.00', '200.00', -60, -45); // 31–60
  await invoice(b!.id, t.branch.id, 'PAID', 'USD', '300.00', '300.00', 0, 30);
  await invoice(b!.id, t.branch.id, 'DRAFT', 'TZS', '999.00', '0.00', 0, 30); // left out
  await invoice(b!.id, t.branch.id, 'VOID', 'TZS', '777.00', '0.00', 0, 30); // left out
  await invoice(a!.id, other.id, 'ISSUED', 'TZS', '400.00', '0.00', -120, -100); // over 90, other branch

  owner = await login(t.slug, t.email);
  const accountant = await createUser(tenantId, 'accountant', { branchIds: [t.branch.id] });
  restricted = await login(t.slug, accountant.email);
});

describe('report figures', () => {
  it('sales report: per customer and currency, drafts and voids left out', async () => {
    const r = expectStatus(
      await owner.auth(api().get(`/api/v1/reports/sales?from=${yearAgo}&to=${today}`)),
      200,
    );
    expect(r.rows).toEqual([
      expect.objectContaining({
        customer: expect.objectContaining({ code: 'FA' }),
        currency: 'TZS',
        invoiceCount: 3,
        invoiced: '1900.00',
        paid: '200.00',
        outstanding: '1700.00',
      }),
      expect.objectContaining({
        customer: expect.objectContaining({ code: 'FB' }),
        currency: 'USD',
        invoiceCount: 1,
        invoiced: '300.00',
        paid: '300.00',
        outstanding: '0.00',
      }),
    ]);
    expect(r.totals).toEqual([
      {
        currency: 'TZS',
        invoiced: '1900.00',
        credited: '0.00',
        paid: '200.00',
        outstanding: '1700.00',
      },
      {
        currency: 'USD',
        invoiced: '300.00',
        credited: '0.00',
        paid: '300.00',
        outstanding: '0.00',
      },
    ]);
  });

  it('aging report: open balances by how late they are', async () => {
    const r = expectStatus(await owner.auth(api().get(`/api/v1/reports/aging?asOf=${today}`)), 200);
    expect(r.rows).toEqual([
      {
        customer: expect.objectContaining({ code: 'FA' }),
        currency: 'TZS',
        current: '1000.00',
        days1to30: '0.00',
        days31to60: '300.00',
        days61to90: '0.00',
        over90: '400.00',
        total: '1700.00',
      },
    ]);
  });

  it('dashboard: outstanding, overdue and invoiced this month', async () => {
    const d = expectStatus(await owner.auth(api().get('/api/v1/dashboard')), 200);
    expect(d.finance.outstanding).toEqual([{ currency: 'TZS', amount: '1700.00' }]);
    expect(d.finance.overdue).toEqual([{ currency: 'TZS', amount: '700.00' }]);
    expect(d.finance.invoicedThisMonth).toEqual(
      expect.arrayContaining([
        { currency: 'TZS', amount: '1000.00' },
        { currency: 'USD', amount: '300.00' },
      ]),
    );
    const month = today.slice(0, 7);
    expect(d.finance.revenueByMonth).toContainEqual({
      month,
      currency: 'USD',
      amount: '300.00',
    });
  });

  it('branch-restricted users only see their branches', async () => {
    const sales = expectStatus(
      await restricted.auth(api().get(`/api/v1/reports/sales?from=${yearAgo}&to=${today}`)),
      200,
    );
    expect(sales.rows[0]).toMatchObject({ currency: 'TZS', invoiceCount: 2, invoiced: '1500.00' });
    const d = expectStatus(await restricted.auth(api().get('/api/v1/dashboard')), 200);
    expect(d.finance.outstanding).toEqual([{ currency: 'TZS', amount: '1300.00' }]);
    expect(d.finance.overdue).toEqual([{ currency: 'TZS', amount: '300.00' }]);
  });
});

describe('order board', () => {
  it('shows the same piece counts as the order list', async () => {
    const t = await createTenant('board');
    const s = await login(t.slug, t.email);
    const f = await seedOps(s);
    const a = await createOrder(s, f, t.branch.id, { sheets: 7, towels: 5 });
    const b = await createOrder(s, f, t.branch.id, { sheets: 30, towels: 1 });
    const board = expectStatus(await s.auth(api().get('/api/v1/orders/board')), 200);
    const list = expectStatus(await s.auth(api().get('/api/v1/orders?pageSize=100')), 200);
    for (const id of [a.id, b.id]) {
      const onBoard = board.data.find((o: { id: string }) => o.id === id);
      const inList = list.data.find((o: { id: string }) => o.id === id);
      expect(onBoard).toEqual(inList);
    }
    expect(board.data.find((o: { id: string }) => o.id === a.id).pieces).toBe(12);
  });
});
