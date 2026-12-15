/**
 * Quotations: drafts that can change, sending (gapless numbers, frozen afterwards), the
 * customer's answer from the portal or recorded by staff, expiry, cancellation, copies, the price
 * list made from an accepted quotation, the PDF and CSV, permissions, the portal and other
 * workspaces.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatDateOnly, localDate, parseDateOnly } from '../src/lib/dates.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

const TZ = 'Africa/Dar_es_Salaam';
const today = localDate(new Date(), TZ);
const D = (days: number) => formatDateOnly(addDays(parseDateOnly(today), days));
const year = today.slice(0, 4);

let tenantId: string;
let customerId: string;
let otherCustomerId: string;
let serviceId: string;
let towelId: string;
let sheetId: string;
let foreignServiceId: string;
let owner: Session;
let accountant: Session;
let accountantUserId: string;
let manager: Session;
let receptionist: Session;
let outsider: Session;
let portalUser: Session;
let portalUserId: string;
let otherPortalUser: Session;

const body = (overrides: Record<string, unknown> = {}) => ({
  customerId,
  title: 'Weekly linen service for 40 rooms',
  validUntil: D(30),
  notes: 'Collection and delivery twice a week included.',
  lines: [
    {
      serviceId,
      linenCategoryId: towelId,
      description: 'Bath towels · Wash & iron',
      quantity: '400',
      unit: 'PIECE',
      unitPrice: '1200',
    },
    {
      serviceId,
      linenCategoryId: sheetId,
      description: 'Bed sheets · Wash & iron',
      quantity: '120.5',
      unit: 'KG',
      unitPrice: '2500',
    },
    {
      description: 'Collection and delivery (per month)',
      quantity: '1',
      unit: 'PIECE',
      unitPrice: '50000',
    },
  ],
  ...overrides,
});

const create = async (s: Session = owner, overrides: Record<string, unknown> = {}) =>
  expectStatus(await s.auth(api().post('/api/v1/quotations')).send(body(overrides)), 201);
const send = (s: Session, id: string) => s.auth(api().post(`/api/v1/quotations/${id}/send`));
const sent = async (overrides: Record<string, unknown> = {}) => {
  const q = await create(owner, overrides);
  return expectStatus(await send(owner, q.id), 200);
};
const portalAccept = (s: Session, id: string) =>
  s.auth(api().post(`/api/v1/portal/quotations/${id}/accept`)).send({});

beforeAll(async () => {
  const t = await createTenant('quote');
  tenantId = t.tenant.id;
  await prisma.tenantSettings.update({ where: { tenantId }, data: { vatEnabled: true } });
  customerId = (
    await prisma.customer.create({ data: { tenantId, code: 'QT1', name: 'Quote Hotel' } })
  ).id;
  otherCustomerId = (
    await prisma.customer.create({ data: { tenantId, code: 'QT2', name: 'Other Lodge' } })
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
  receptionist = await login(t.slug, (await createUser(tenantId, 'receptionist')).email);
  const p = await createUser(tenantId, 'customer', { customerId });
  portalUserId = p.id;
  portalUser = await login(t.slug, p.email);
  otherPortalUser = await login(
    t.slug,
    (await createUser(tenantId, 'customer', { customerId: otherCustomerId })).email,
  );
  const other = await createTenant('quote-other');
  outsider = await login(other.slug, other.email);
  foreignServiceId = (
    await prisma.service.create({
      data: { tenantId: other.tenant.id, code: 'X', name: 'Foreign service' },
    })
  ).id;
});

describe('drafts', () => {
  it('prices lines, adds VAT at the workspace rate and defaults to the customer currency', async () => {
    const q = await create();
    expect(q).toMatchObject({
      quotationNumber: null,
      status: 'DRAFT',
      expired: false,
      customer: { id: customerId, code: 'QT1' },
      currency: 'TZS',
      issueDate: null,
      validUntil: D(30),
      // 400 × 1 200 + 120.5 × 2 500 + 50 000 = 831 250; VAT 18% = 149 625.
      subtotal: '831250.00',
      vatRatePct: '18.00',
      taxTotal: '149625.00',
      total: '980875.00',
      priceableLines: 2,
      createdBy: 'Owner',
    });
    expect(q.lines.map((l: Record<string, unknown>) => l.amount)).toEqual([
      '480000.00',
      '301250.00',
      '50000.00',
    ]);
    expect(q.lines[0]).toMatchObject({
      service: { id: serviceId, name: 'Wash & iron' },
      linenCategory: { id: towelId, name: 'Bath towel' },
      quantity: '400.000',
      unit: 'PIECE',
    });
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId, action: 'quotation.created', entityId: q.id },
    });
    expect(audit?.changes).toMatchObject({ customer: 'QT1', total: '980875.00' });
  });

  it('gives the form its starting values: today, a 30-day validity and the VAT rate', async () => {
    const res = await owner.auth(api().get('/api/v1/quotations/defaults'));
    expectStatus(res, 200);
    expect(res.body).toEqual({ today: D(0), validUntil: D(30), vatRatePct: '18.00' });
  });

  it('refuses lines the workspace does not know, half-linked lines and repeated pairs', async () => {
    const line = body().lines[0]!;
    const res = (lines: unknown[]) =>
      owner.auth(api().post('/api/v1/quotations')).send(body({ lines }));
    expectStatus(await res([{ ...line, serviceId: foreignServiceId }]), 422);
    expectStatus(await res([{ ...line, linenCategoryId: null }]), 422);
    expectStatus(await res([line, { ...line, quantity: '1' }]), 422);
    expectStatus(await res([]), 422);
    expectStatus(
      await owner.auth(api().post('/api/v1/quotations')).send(body({ validUntil: D(-1) })),
      422,
    );
    const inactive = await prisma.customer.create({
      data: { tenantId, code: 'QTX', name: 'Closed Inn', isActive: false },
    });
    expectStatus(
      await owner.auth(api().post('/api/v1/quotations')).send(body({ customerId: inactive.id })),
      422,
    );
  });

  it('can be edited and deleted while a draft, never once sent', async () => {
    const q = await create();
    const edited = expectStatus(
      await owner
        .auth(api().put(`/api/v1/quotations/${q.id}`))
        .send(body({ title: 'Revised offer', lines: [body().lines[2]] })),
      200,
    );
    expect(edited).toMatchObject({
      title: 'Revised offer',
      subtotal: '50000.00',
      total: '59000.00',
    });
    expect(edited.lines).toHaveLength(1);

    expectStatus(await send(owner, q.id), 200);
    const late = await owner.auth(api().put(`/api/v1/quotations/${q.id}`)).send(body());
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('QUOTATION_NOT_DRAFT');
    expectStatus(await owner.auth(api().delete(`/api/v1/quotations/${q.id}`)), 409);

    const draft = await create();
    expect((await owner.auth(api().delete(`/api/v1/quotations/${draft.id}`))).status).toBeLessThan(
      300,
    );
    expectStatus(await owner.auth(api().get(`/api/v1/quotations/${draft.id}`)), 404);
    expect(
      await prisma.auditLog.count({
        where: { tenantId, action: 'quotation.deleted', entityId: draft.id },
      }),
    ).toBe(1);
  });
});

describe('sending', () => {
  it('numbers, dates and freezes the quotation and tells the customer in the portal', async () => {
    const q = await sent();
    expect(q).toMatchObject({
      quotationNumber: expect.stringMatching(new RegExp(`^QUO-${year}-\\d{6}$`)),
      status: 'SENT',
      issueDate: today,
      sentBy: 'Owner',
    });
    const notice = await prisma.notification.findFirst({
      where: { tenantId, userId: portalUserId, type: 'portal.quotation_sent' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notice?.title).toContain(q.quotationNumber);
    expectStatus(await send(owner, q.id), 409);
  });

  it('gives one number when two people send the same draft at once, and no gaps', async () => {
    const q = await create();
    const results = await Promise.all([send(owner, q.id), send(accountant, q.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const next = await sent();
    const n = (s: string) => Number(s.slice(-6));
    const first = (await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } }))
      .quotationNumber!;
    expect(n(next.quotationNumber)).toBe(n(first) + 1);
  });

  it('refuses to send a draft whose validity date has passed', async () => {
    const q = await create();
    await prisma.quotation.update({
      where: { id: q.id },
      data: { validUntil: parseDateOnly(D(-1)) },
    });
    expectStatus(await send(owner, q.id), 422);
  });
});

describe('answers', () => {
  it('lets the customer accept in the portal and tells the staff who can act on it', async () => {
    const q = await sent();
    const list = expectStatus(await portalUser.auth(api().get('/api/v1/portal/quotations')), 200);
    expect(list.data.map((r: { id: string }) => r.id)).toContain(q.id);
    expect(list.data.every((r: { status: string }) => r.status !== 'DRAFT')).toBe(true);

    const accepted = expectStatus(await portalAccept(portalUser, q.id), 200);
    expect(accepted).toMatchObject({ id: q.id, status: 'ACCEPTED' });
    const detail = expectStatus(await owner.auth(api().get(`/api/v1/quotations/${q.id}`)), 200);
    expect(detail).toMatchObject({ status: 'ACCEPTED', responseChannel: 'PORTAL' });
    expect(detail.respondedAt).not.toBeNull();

    const notice = await prisma.notification.findFirst({
      where: { tenantId, userId: accountantUserId, type: 'quotation.accepted' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notice?.link).toBe(`/quotations/${q.id}`);
    const again = await portalAccept(portalUser, q.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('QUOTATION_NOT_OPEN');
  });

  it('lets the customer decline with a reason, or staff record either answer', async () => {
    const a = await sent();
    const declined = expectStatus(
      await portalUser
        .auth(api().post(`/api/v1/portal/quotations/${a.id}/decline`))
        .send({ reason: 'We found a cheaper offer' }),
      200,
    );
    expect(declined).toMatchObject({
      status: 'DECLINED',
      responseNote: 'We found a cheaper offer',
    });

    const b = await sent();
    const byStaff = expectStatus(
      await accountant
        .auth(api().post(`/api/v1/quotations/${b.id}/accept`))
        .send({ note: 'Signed copy received by email' }),
      200,
    );
    expect(byStaff).toMatchObject({
      status: 'ACCEPTED',
      responseChannel: 'STAFF',
      respondedBy: expect.any(String),
      responseNote: 'Signed copy received by email',
    });
  });

  it('treats a sent quotation past its validity date as expired: listed so, not acceptable', async () => {
    const q = await sent();
    await prisma.quotation.update({
      where: { id: q.id },
      data: { validUntil: parseDateOnly(D(-1)) },
    });
    const expired = expectStatus(
      await owner.auth(api().get('/api/v1/quotations')).query({ status: 'EXPIRED' }),
      200,
    );
    expect(expired.data.map((r: { id: string }) => r.id)).toContain(q.id);
    const open = expectStatus(
      await owner.auth(api().get('/api/v1/quotations')).query({ status: 'SENT' }),
      200,
    );
    expect(open.data.map((r: { id: string }) => r.id)).not.toContain(q.id);
    expect(
      expectStatus(await owner.auth(api().get(`/api/v1/quotations/${q.id}`)), 200).expired,
    ).toBe(true);
    const res = await portalAccept(portalUser, q.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('QUOTATION_EXPIRED');
    expect(
      (await accountant.auth(api().post(`/api/v1/quotations/${q.id}/accept`)).send({})).status,
    ).toBe(409);
  });

  it('cancels a sent quotation with a reason; drafts are deleted instead', async () => {
    const q = await sent();
    const cancelled = expectStatus(
      await owner
        .auth(api().post(`/api/v1/quotations/${q.id}/cancel`))
        .send({ reason: 'Prices revised for the new season' }),
      200,
    );
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Prices revised for the new season',
    });
    expectStatus(await portalAccept(portalUser, q.id), 409);
    const draft = await create();
    expectStatus(
      await owner
        .auth(api().post(`/api/v1/quotations/${draft.id}/cancel`))
        .send({ reason: 'Not needed' }),
      409,
    );
  });

  it('copies any quotation into a new draft for revision', async () => {
    const q = await sent();
    const copy = expectStatus(
      await manager.auth(api().post(`/api/v1/quotations/${q.id}/copy`)),
      201,
    );
    expect(copy).toMatchObject({
      status: 'DRAFT',
      quotationNumber: null,
      title: q.title,
      total: q.total,
      validUntil: D(30),
      copiedFrom: { id: q.id, quotationNumber: q.quotationNumber },
    });
    expect(copy.lines).toHaveLength(3);
  });
});

describe('price list from an accepted quotation', () => {
  it('creates a customer price list from the priced lines, once', async () => {
    const q = await sent();
    expectStatus(await portalAccept(portalUser, q.id), 200);

    // The accountant can view prices but not create price lists.
    expectStatus(await accountant.auth(api().post(`/api/v1/quotations/${q.id}/price-list`)), 403);

    const converted = expectStatus(
      await owner.auth(api().post(`/api/v1/quotations/${q.id}/price-list`)),
      200,
    );
    expect(converted.convertedAt).not.toBeNull();
    expect(converted.priceList.name).toContain(q.quotationNumber);
    const list = await prisma.priceList.findUniqueOrThrow({
      where: { id: converted.priceList.id },
      include: { items: true },
    });
    expect(list).toMatchObject({ customerId, currency: 'TZS', isActive: true });
    expect(formatDateOnly(list.validFrom!)).toBe(today);
    expect(
      list.items.map((i) => [i.linenCategoryId, i.unit, i.unitPrice.toFixed(2)]).sort(),
    ).toEqual(
      [
        [sheetId, 'KG', '2500.00'],
        [towelId, 'PIECE', '1200.00'],
      ].sort(),
    );

    // Orders for this customer are now priced from it.
    const quote = expectStatus(
      await owner.auth(api().get('/api/v1/price-lists/quote')).query({ customerId }),
      200,
    );
    expect(quote.priceList.id).toBe(list.id);

    const again = await owner.auth(api().post(`/api/v1/quotations/${q.id}/price-list`));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('QUOTATION_CONVERTED');
  });

  it('refuses quotations that are not accepted, have nothing priced or use another currency', async () => {
    const open = await sent();
    expectStatus(await owner.auth(api().post(`/api/v1/quotations/${open.id}/price-list`)), 409);

    const unpriced = await sent({ lines: [body().lines[2]] });
    expectStatus(await portalAccept(portalUser, unpriced.id), 200);
    expectStatus(await owner.auth(api().post(`/api/v1/quotations/${unpriced.id}/price-list`)), 400);

    const usd = await sent({ currency: 'USD' });
    expectStatus(await portalAccept(portalUser, usd.id), 200);
    const res = await owner.auth(api().post(`/api/v1/quotations/${usd.id}/price-list`));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('QUOTATION_CURRENCY_MISMATCH');
  });
});

describe('documents', () => {
  const binary = (path: string, s: Session) =>
    s
      .auth(api().get(path))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  it('renders the PDF on one page, for staff and for the customer', async () => {
    const q = await sent();
    for (const [path, s] of [
      [`/api/v1/quotations/${q.id}/pdf`, owner],
      [`/api/v1/portal/quotations/${q.id}/pdf`, portalUser],
    ] as const) {
      const res = await binary(path, s);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toContain(`${q.quotationNumber}.pdf`);
      const pdf = res.body as Buffer;
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1);
    }
  });

  it('exports the filtered list as CSV, audited', async () => {
    const res = await owner
      .auth(api().get('/api/v1/quotations/export'))
      .query({ status: 'ACCEPTED' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text.split('\n')[0]).toContain('quotation_number');
    expect(res.text).toContain('ACCEPTED');
    expect(res.text).not.toContain(',DRAFT,');
    expect(
      await prisma.auditLog.count({ where: { tenantId, action: 'quotation.exported' } }),
    ).toBeGreaterThan(0);
  });
});

describe('access', () => {
  it('follows the role permissions', async () => {
    expectStatus(await receptionist.auth(api().get('/api/v1/quotations')), 403);
    expectStatus(await receptionist.auth(api().get('/api/v1/quotations/defaults')), 403);
    expectStatus(await receptionist.auth(api().post('/api/v1/quotations')).send(body()), 403);
    const q = await create(manager);
    expectStatus(await send(accountant, q.id), 200);
    expectStatus(await receptionist.auth(api().get(`/api/v1/quotations/${q.id}/pdf`)), 403);
  });

  it('hides quotations from other workspaces', async () => {
    const q = await sent();
    for (const res of [
      await outsider.auth(api().get(`/api/v1/quotations/${q.id}`)),
      await outsider.auth(api().get(`/api/v1/quotations/${q.id}/pdf`)),
      await send(outsider, q.id),
      await outsider.auth(api().post(`/api/v1/quotations/${q.id}/accept`)).send({}),
      await outsider.auth(api().post(`/api/v1/quotations/${q.id}/copy`)),
      await outsider.auth(api().put(`/api/v1/quotations/${q.id}`)).send(body()),
    ]) {
      expect(res.status).toBe(404);
    }
    const list = expectStatus(await outsider.auth(api().get('/api/v1/quotations')), 200);
    expect(list.meta.total).toBe(0);
    // Another workspace cannot quote this workspace's customer either.
    expectStatus(await outsider.auth(api().post('/api/v1/quotations')).send(body()), 422);
  });

  it('shows portal users only their own sent quotations', async () => {
    const mine = await sent();
    const draft = await create();
    const theirs = expectStatus(
      await owner.auth(api().get('/api/v1/portal/quotations')).query({}),
      403,
    );
    expect(theirs).toBeDefined();
    const other = expectStatus(
      await otherPortalUser.auth(api().get('/api/v1/portal/quotations')),
      200,
    );
    expect(other.data.map((r: { id: string }) => r.id)).not.toContain(mine.id);
    for (const res of [
      await otherPortalUser.auth(api().get(`/api/v1/portal/quotations/${mine.id}/pdf`)),
      await portalAccept(otherPortalUser, mine.id),
      await portalUser.auth(api().get(`/api/v1/portal/quotations/${draft.id}/pdf`)),
      await portalAccept(portalUser, draft.id),
    ]) {
      expect(res.status).toBe(404);
    }
    // Portal accounts cannot reach the back-office endpoints.
    expectStatus(await portalUser.auth(api().get('/api/v1/quotations')), 403);
    expectStatus(
      await portalUser.auth(api().post(`/api/v1/quotations/${mine.id}/accept`)).send({}),
      403,
    );
  });
});
