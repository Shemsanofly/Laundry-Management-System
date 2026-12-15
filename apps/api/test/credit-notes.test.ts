/**
 * Credit notes: issued against an open invoice, never more than what is still owed, VAT at the
 * invoice's rate, numbered without gaps, voided (not edited) with a reason. Balances, statuses,
 * reports, the portal, permissions, branch restrictions and other workspaces are all checked.
 */
import { Prisma } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, localDate, parseDateOnly } from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

const TZ = 'Africa/Dar_es_Salaam';
const today = localDate(new Date(), TZ);
const year = today.slice(0, 4);

let tenantId: string;
let branchId: string;
let otherBranchId: string;
let customerId: string;
let owner: Session;
let accountantA: Session;
let receptionist: Session;
let outsider: Session;
let portalUser: Session;
let otherPortalUser: Session;
let seq = 0;

/** An issued invoice with one line, VAT 18%: subtotal + VAT = total. */
async function issuedInvoice(
  opts: { subtotal?: string; branch?: string; status?: 'ISSUED' | 'DRAFT'; issued?: number } = {},
) {
  const subtotal = new Prisma.Decimal(opts.subtotal ?? '1000.00');
  const tax = subtotal.times(18).div(100).toDecimalPlaces(2);
  const draft = opts.status === 'DRAFT';
  return prisma.invoice.create({
    data: {
      tenantId,
      branchId: opts.branch ?? branchId,
      customerId,
      status: opts.status ?? 'ISSUED',
      currency: 'TZS',
      invoiceNumber: draft ? null : `INV-CN-${++seq}-${Date.now()}`,
      subtotal,
      vatRatePct: new Prisma.Decimal(18),
      taxTotal: tax,
      total: subtotal.plus(tax),
      issueDate: draft ? null : addDays(parseDateOnly(today), opts.issued ?? -3),
      dueDate: draft ? null : addDays(parseDateOnly(today), 27),
      billingName: 'Hotel Billing Ltd',
      lines: {
        create: {
          description: 'Bed sheets · Wash & iron',
          quantity: new Prisma.Decimal(10),
          unit: 'pcs',
          unitPrice: subtotal.div(10),
          amount: subtotal,
        },
      },
    },
  });
}

const credit = (s: Session, invoiceId: string, body: object) =>
  s.auth(api().post(`/api/v1/invoices/${invoiceId}/credit-notes`)).send(body);
const line = (quantity: string, unitPrice: string, description = 'Torn sheets refunded') => ({
  description,
  quantity,
  unit: 'pcs',
  unitPrice,
});
const invoiceOf = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  const t = await createTenant('credit');
  tenantId = t.tenant.id;
  branchId = t.branch.id;
  otherBranchId = (await prisma.branch.create({ data: { tenantId, code: 'OTH', name: 'Other' } }))
    .id;
  customerId = (
    await prisma.customer.create({ data: { tenantId, code: 'CN1', name: 'Credit Hotel' } })
  ).id;
  owner = await login(t.slug, t.email);
  const acc = await createUser(tenantId, 'accountant', { branchIds: [branchId] });
  accountantA = await login(t.slug, acc.email);
  const rec = await createUser(tenantId, 'receptionist');
  receptionist = await login(t.slug, rec.email);
  const p = await createUser(tenantId, 'customer', { customerId });
  portalUser = await login(t.slug, p.email);
  const p2 = await createUser(tenantId, 'customer');
  otherPortalUser = await login(t.slug, p2.email);
  const other = await createTenant('credit-other');
  outsider = await login(other.slug, other.email);
});

describe('issuing a credit note', () => {
  it('credits part of an invoice with VAT at the invoice rate, numbered and audited', async () => {
    const inv = await issuedInvoice();
    const cn = expectStatus(
      await credit(owner, inv.id, {
        reason: 'Two sheets torn in the wash',
        lines: [line('2', '100')],
      }),
      201,
    );
    expect(cn).toMatchObject({
      creditNoteNumber: expect.stringMatching(new RegExp(`^CN-${year}-\\d{6}$`)),
      status: 'ISSUED',
      invoice: { id: inv.id, invoiceNumber: inv.invoiceNumber },
      issueDate: today,
      subtotal: '200.00',
      vatRatePct: '18.00',
      taxTotal: '36.00',
      total: '236.00',
      billingName: 'Hotel Billing Ltd',
      reason: 'Two sheets torn in the wash',
    });
    expect(cn.lines).toEqual([
      expect.objectContaining({ quantity: '2.000', unitPrice: '100.00', amount: '200.00' }),
    ]);

    const detail = expectStatus(await owner.auth(api().get(`/api/v1/invoices/${inv.id}`)), 200);
    expect(detail).toMatchObject({
      status: 'ISSUED',
      total: '1180.00',
      amountCredited: '236.00',
      balance: '944.00',
      // The invoice itself is not changed.
      subtotal: '1000.00',
      lines: [expect.objectContaining({ amount: '1000.00' })],
      creditNotes: [expect.objectContaining({ id: cn.id, total: '236.00', status: 'ISSUED' })],
    });
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId, action: 'credit_note.issued', entityId: cn.id },
    });
    expect(audit?.changes).toMatchObject({
      creditNoteNumber: cn.creditNoteNumber,
      total: '236.00',
      reason: 'Two sheets torn in the wash',
    });
  });

  it('never credits more than is still owed, and payments respect the credit', async () => {
    const inv = await issuedInvoice(); // 1180.00
    expectStatus(
      await credit(owner, inv.id, { reason: 'Late delivery', lines: [line('1', '500')] }),
      201,
    ); // 590
    const over = await credit(owner, inv.id, {
      reason: 'Too much',
      lines: [line('1', '500.01')], // 590.01 > 590.00 still owed
    });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('CREDIT_EXCEEDS_BALANCE');
    expect((await invoiceOf(inv.id)).amountCredited.toFixed(2)).toBe('590.00');

    // A payment can only cover what is left after the credit.
    const pay = (amount: string) =>
      owner.auth(api().post('/api/v1/payments')).send({
        customerId,
        amount,
        method: 'CASH',
        receivedAt: new Date().toISOString(),
        idempotencyKey: `cn-pay-${amount}-${Date.now()}`,
        allocations: [{ invoiceId: inv.id, amount }],
      });
    expect((await pay('590.01')).status).toBe(400);
    expectStatus(await pay('290.00'), 201);
    expect((await invoiceOf(inv.id)).status).toBe('PARTIALLY_PAID');

    // Crediting the rest settles it: PAID, since something was paid.
    expectStatus(
      await credit(owner, inv.id, { reason: 'Goodwill', lines: [line('1', '254.24')] }), // 300.00
      201,
    );
    const settled = await invoiceOf(inv.id);
    expect(settled.status).toBe('PAID');
    expect(settled.amountPaid.plus(settled.amountCredited).equals(settled.total)).toBe(true);
    const closed = await credit(owner, inv.id, { reason: 'Again', lines: [line('1', '1')] });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('INVOICE_NOT_OPEN');
  });

  it('marks an unpaid invoice credited in full as CREDITED', async () => {
    const inv = await issuedInvoice({ subtotal: '100.00' }); // 118.00
    expectStatus(
      await credit(owner, inv.id, { reason: 'Wrong customer billed', lines: [line('1', '100')] }),
      201,
    );
    const r = expectStatus(await owner.auth(api().get(`/api/v1/invoices/${inv.id}`)), 200);
    expect(r).toMatchObject({ status: 'CREDITED', balance: '0.00', amountCredited: '118.00' });
    // Settled: not offered for payment any more.
    const open = expectStatus(
      await owner.auth(api().get(`/api/v1/payments/open-invoices?customerId=${customerId}`)),
      200,
    );
    expect(open.data.map((i: { id: string }) => i.id)).not.toContain(inv.id);
  });

  it('refuses drafts, future dates and dates before the invoice', async () => {
    const draft = await issuedInvoice({ status: 'DRAFT' });
    const d = await credit(owner, draft.id, { reason: 'Draft', lines: [line('1', '1')] });
    expect(d.status).toBe(409);
    expect(d.body.error.code).toBe('INVOICE_NOT_OPEN');

    const inv = await issuedInvoice({ issued: -3 });
    const future = await credit(owner, inv.id, {
      reason: 'Future',
      issueDate: addDays(parseDateOnly(today), 1).toISOString().slice(0, 10),
      lines: [line('1', '1')],
    });
    expect(future.status).toBe(400);
    const before = await credit(owner, inv.id, {
      reason: 'Before',
      issueDate: addDays(parseDateOnly(today), -4).toISOString().slice(0, 10),
      lines: [line('1', '1')],
    });
    expect(before.status).toBe(400);
    expect((await credit(owner, inv.id, { reason: 'x', lines: [line('1', '1')] })).status).toBe(
      422,
    );
    expect((await credit(owner, inv.id, { reason: 'No lines', lines: [] })).status).toBe(422);
    expect((await invoiceOf(inv.id)).amountCredited.toFixed(2)).toBe('0.00');
  });

  it('lets only one of two simultaneous credit notes through when both cannot fit', async () => {
    const inv = await issuedInvoice(); // 1180.00
    const [a, b] = await Promise.all([
      credit(owner, inv.id, { reason: 'Race A', lines: [line('1', '600')] }), // 708
      credit(owner, inv.id, { reason: 'Race B', lines: [line('1', '600')] }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    expect((await invoiceOf(inv.id)).amountCredited.toFixed(2)).toBe('708.00');
  });

  it('numbers credit notes in sequence without gaps', async () => {
    const before = await prisma.creditNote.count({ where: { tenantId } });
    const inv = await issuedInvoice();
    const one = expectStatus(
      await credit(owner, inv.id, { reason: 'One', lines: [line('1', '10')] }),
      201,
    );
    await credit(owner, inv.id, { reason: 'Refused', lines: [line('1', '5000')] }); // rolled back
    const two = expectStatus(
      await credit(owner, inv.id, { reason: 'Two', lines: [line('1', '10')] }),
      201,
    );
    const n = (s: string) => Number(s.split('-')[2]);
    expect(n(one.creditNoteNumber)).toBe(before + 1);
    expect(n(two.creditNoteNumber)).toBe(before + 2);
  });
});

describe('voiding', () => {
  it('voids a credit note with a reason: the amount is owed again, the note keeps its number', async () => {
    const inv = await issuedInvoice({ subtotal: '100.00' });
    const cn = expectStatus(
      await credit(owner, inv.id, { reason: 'Mistake', lines: [line('1', '100')] }),
      201,
    );
    expect((await invoiceOf(inv.id)).status).toBe('CREDITED');

    // An invoice with credit notes cannot be voided until they are.
    const voidInvoice = () =>
      owner.auth(api().post(`/api/v1/invoices/${inv.id}/void`)).send({ reason: 'Wrong orders' });
    const blocked = await voidInvoice();
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('INVOICE_HAS_CREDIT_NOTES');

    const voided = expectStatus(
      await owner
        .auth(api().post(`/api/v1/credit-notes/${cn.id}/void`))
        .send({ reason: 'Issued on the wrong invoice' }),
      200,
    );
    expect(voided).toMatchObject({
      status: 'VOID',
      creditNoteNumber: cn.creditNoteNumber,
      voidReason: 'Issued on the wrong invoice',
    });
    const after = await invoiceOf(inv.id);
    expect(after.status).toBe('ISSUED');
    expect(after.amountCredited.toFixed(2)).toBe('0.00');
    const again = await owner
      .auth(api().post(`/api/v1/credit-notes/${cn.id}/void`))
      .send({ reason: 'Twice' });
    expect(again.status).toBe(409);
    expect((await invoiceOf(inv.id)).amountCredited.toFixed(2)).toBe('0.00');

    expectStatus(await voidInvoice(), 200);
  });
});

describe('who can see and issue credit notes', () => {
  it('needs invoices.approve to issue or void; invoices.view to read', async () => {
    const inv = await issuedInvoice();
    const denied = await credit(receptionist, inv.id, {
      reason: 'Not mine',
      lines: [line('1', '1')],
    });
    expect(denied.status).toBe(403);
    const cn = expectStatus(
      await credit(owner, inv.id, { reason: 'Yes', lines: [line('1', '1')] }),
      201,
    );
    expect(
      (
        await receptionist
          .auth(api().post(`/api/v1/credit-notes/${cn.id}/void`))
          .send({ reason: 'Not allowed' })
      ).status,
    ).toBe(403);
    expectStatus(await receptionist.auth(api().get(`/api/v1/credit-notes/${cn.id}`)), 200);
    expect((await prisma.creditNote.findUniqueOrThrow({ where: { id: cn.id } })).status).toBe(
      'ISSUED',
    );
  });

  it('keeps a branch-restricted user to their branches', async () => {
    const elsewhere = await issuedInvoice({ branch: otherBranchId });
    const cn = expectStatus(
      await credit(owner, elsewhere.id, { reason: 'Other branch', lines: [line('1', '1')] }),
      201,
    );
    expect(
      (await credit(accountantA, elsewhere.id, { reason: 'Not mine', lines: [line('1', '1')] }))
        .status,
    ).toBe(404);
    expect((await accountantA.auth(api().get(`/api/v1/credit-notes/${cn.id}`))).status).toBe(404);
    expect(
      (
        await accountantA
          .auth(api().post(`/api/v1/credit-notes/${cn.id}/void`))
          .send({ reason: 'Nope' })
      ).status,
    ).toBe(404);
    const list = expectStatus(
      await accountantA.auth(api().get('/api/v1/credit-notes?pageSize=100')),
      200,
    );
    expect(list.data.map((c: { id: string }) => c.id)).not.toContain(cn.id);
    // The accountant can issue in their own branch.
    const own = await issuedInvoice();
    expectStatus(
      await credit(accountantA, own.id, { reason: 'Own branch', lines: [line('1', '1')] }),
      201,
    );
  });

  it('never reaches another workspace', async () => {
    const inv = await issuedInvoice();
    const cn = expectStatus(
      await credit(owner, inv.id, { reason: 'Mine', lines: [line('1', '1')] }),
      201,
    );
    expect(
      (await credit(outsider, inv.id, { reason: 'Theirs', lines: [line('1', '1')] })).status,
    ).toBe(404);
    for (const path of [`/api/v1/credit-notes/${cn.id}`, `/api/v1/credit-notes/${cn.id}/pdf`]) {
      expect((await outsider.auth(api().get(path))).status).toBe(404);
    }
    expect(
      (
        await outsider
          .auth(api().post(`/api/v1/credit-notes/${cn.id}/void`))
          .send({ reason: 'Theirs' })
      ).status,
    ).toBe(404);
    const list = expectStatus(
      await outsider.auth(api().get('/api/v1/credit-notes?pageSize=100')),
      200,
    );
    expect(list.meta.total).toBe(0);
    expect((await prisma.creditNote.findUniqueOrThrow({ where: { id: cn.id } })).status).toBe(
      'ISSUED',
    );
  });
});

describe('documents, lists and the portal', () => {
  it('lists, exports and prints credit notes', async () => {
    const inv = await issuedInvoice();
    const cn = expectStatus(
      await credit(owner, inv.id, { reason: 'Printed', lines: [line('1', '50')] }),
      201,
    );
    const list = expectStatus(
      await owner.auth(api().get(`/api/v1/credit-notes?invoiceId=${inv.id}`)),
      200,
    );
    expect(list.data).toEqual([expect.objectContaining({ id: cn.id, total: '59.00' })]);
    const search = expectStatus(
      await owner.auth(api().get(`/api/v1/credit-notes?search=${cn.creditNoteNumber}`)),
      200,
    );
    expect(search.meta.total).toBe(1);
    const pdf = await owner.auth(api().get(`/api/v1/credit-notes/${cn.id}/pdf`));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const csv = await owner.auth(api().get(`/api/v1/credit-notes/export?invoiceId=${inv.id}`));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(cn.creditNoteNumber);
    expect(csv.text).toContain('Printed');
  });

  it('shows the customer their own credit notes only', async () => {
    const inv = await issuedInvoice();
    const cn = expectStatus(
      await credit(owner, inv.id, { reason: 'Portal', lines: [line('1', '10')] }),
      201,
    );
    const mine = expectStatus(
      await portalUser.auth(api().get('/api/v1/portal/credit-notes?pageSize=100')),
      200,
    );
    expect(mine.data).toContainEqual(
      expect.objectContaining({ id: cn.id, invoiceId: inv.id, total: '11.80', reason: 'Portal' }),
    );
    expect(
      (await portalUser.auth(api().get(`/api/v1/portal/credit-notes/${cn.id}/pdf`))).status,
    ).toBe(200);
    const invoices = expectStatus(
      await portalUser.auth(api().get('/api/v1/portal/invoices?pageSize=100')),
      200,
    );
    expect(invoices.data.find((i: { id: string }) => i.id === inv.id)).toMatchObject({
      amountCredited: '11.80',
      balance: '1168.20',
    });

    const theirs = expectStatus(
      await otherPortalUser.auth(api().get('/api/v1/portal/credit-notes?pageSize=100')),
      200,
    );
    expect(theirs.meta.total).toBe(0);
    expect(
      (await otherPortalUser.auth(api().get(`/api/v1/portal/credit-notes/${cn.id}/pdf`))).status,
    ).toBe(404);
    // Portal accounts never reach the staff endpoints.
    expect((await portalUser.auth(api().get(`/api/v1/credit-notes/${cn.id}`))).status).toBe(403);
  });
});

describe('figures', () => {
  it('reduces outstanding, aging and sales figures, and nets invoiced revenue', async () => {
    const t = await createTenant('credit-figures');
    const s = await login(t.slug, t.email);
    const c = await prisma.customer.create({
      data: { tenantId: t.tenant.id, code: 'FIG', name: 'Figures Hotel' },
    });
    const inv = await prisma.invoice.create({
      data: {
        tenantId: t.tenant.id,
        branchId: t.branch.id,
        customerId: c.id,
        status: 'ISSUED',
        currency: 'TZS',
        invoiceNumber: 'FIG-1',
        subtotal: new Prisma.Decimal('1000.00'),
        total: new Prisma.Decimal('1000.00'),
        issueDate: parseDateOnly(today),
        dueDate: addDays(parseDateOnly(today), 30),
      },
    });
    expectStatus(
      await s.auth(api().post(`/api/v1/invoices/${inv.id}/credit-notes`)).send({
        reason: 'Price agreed lower',
        lines: [line('1', '250')],
      }),
      201,
    );
    const dash = expectStatus(await s.auth(api().get('/api/v1/dashboard')), 200);
    expect(dash.finance.outstanding).toEqual([{ currency: 'TZS', amount: '750.00' }]);
    expect(dash.finance.invoicedThisMonth).toEqual([{ currency: 'TZS', amount: '750.00' }]);
    const sales = expectStatus(
      await s.auth(api().get(`/api/v1/reports/sales?from=${today}&to=${today}`)),
      200,
    );
    expect(sales.rows[0]).toMatchObject({
      invoiced: '1000.00',
      credited: '250.00',
      paid: '0.00',
      outstanding: '750.00',
    });
    const aging = expectStatus(await s.auth(api().get(`/api/v1/reports/aging?asOf=${today}`)), 200);
    expect(JSON.stringify(aging)).toContain('750.00');
    const customer = expectStatus(await s.auth(api().get(`/api/v1/customers/${c.id}`)), 200);
    expect(customer.balance?.outstanding ?? customer.outstanding).toBe('750.00');
  });
});
