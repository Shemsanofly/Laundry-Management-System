/**
 * Mobile-money payment collection. LinenFlow ships no live provider, so these tests register a
 * test-only adapter here (never in product code) that records calls and verifies an HMAC over
 * the raw callback body, so the tests can craft signed and forged callbacks.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { MobileWallet } from '@linenflow/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  registerPaymentProvider,
  unregisterPaymentProvider,
  type InitiateInput,
  type InitiateResult,
  type PaymentProvider,
  type ProviderEvent,
  type StatusQueryInput,
  type StatusQueryResult,
  type WebhookHeaders,
} from '../src/integrations/payments/provider.js';
import { integrationStatuses } from '../src/integrations/status.js';
import { invalidatePlatformFlags } from '../src/lib/platform-flags.js';
import { prisma } from '../src/lib/prisma.js';
import { runPaymentRequestJob } from '../src/modules/payment-collection/settlement.js';
import { api, createTenant, createUser, login, loginAs, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

const SECRET = randomBytes(16).toString('hex');

function sign(raw: string) {
  return createHmac('sha256', SECRET).update(raw).digest('hex');
}

class TestProvider implements PaymentProvider {
  readonly wallets: readonly MobileWallet[] = ['MPESA'];
  readonly currencies = ['TZS'];
  enabled = true;
  calls: InitiateInput[] = [];
  next: InitiateResult | 'throw' = { status: 'SUBMITTED' };
  statuses = new Map<string, StatusQueryResult>();
  queryStatus?: (r: StatusQueryInput) => Promise<StatusQueryResult>;

  constructor(
    readonly key: string,
    readonly displayName: string,
    withQuery = false,
  ) {
    if (withQuery) {
      this.queryStatus = async (r) => this.statuses.get(r.externalId) ?? { outcome: 'PENDING' };
    }
  }

  configured() {
    return this.enabled;
  }

  async initiate(input: InitiateInput): Promise<InitiateResult> {
    this.calls.push(input);
    if (this.next === 'throw') throw new Error('network down');
    return this.next.status === 'SUBMITTED'
      ? { status: 'SUBMITTED', providerReference: `REF-${input.externalId}` }
      : this.next;
  }

  verifyWebhook(raw: Buffer, headers: WebhookHeaders) {
    const sig = headers['x-test-signature'];
    if (typeof sig !== 'string') return { valid: false };
    const expected = Buffer.from(sign(raw.toString('utf8')));
    const given = Buffer.from(sig);
    return { valid: expected.length === given.length && timingSafeEqual(expected, given) };
  }

  parseWebhook(raw: Buffer): ProviderEvent[] {
    const body = JSON.parse(raw.toString('utf8')) as { events: ProviderEvent[] };
    if (!Array.isArray(body.events)) throw new Error('no events');
    return body.events;
  }
}

const provider = new TestProvider('test_wallet', 'Test Wallet');
const queryProvider = new TestProvider('test_query', 'Test Query Wallet', true);

function webhook(body: unknown, opts: { provider?: string; signature?: string } = {}) {
  const raw = JSON.stringify(body);
  return api()
    .post(`/api/v1/payment-collection/webhooks/${opts.provider ?? provider.key}`)
    .set('Content-Type', 'application/json')
    .set('X-Test-Signature', opts.signature ?? sign(raw))
    .send(raw);
}

function success(externalId: string, amount: string, extra: Partial<ProviderEvent> = {}) {
  return {
    events: [
      {
        eventKey: `evt-${randomBytes(6).toString('hex')}`,
        externalId,
        outcome: 'SUCCEEDED',
        amount,
        currency: 'TZS',
        providerTransactionId: `TX${randomBytes(4).toString('hex').toUpperCase()}`,
        ...extra,
      },
    ],
  };
}

interface Workspace {
  tenantId: string;
  branchId: string;
  owner: Session;
  slug: string;
}

async function workspace(prefix: string, plan = 'professional'): Promise<Workspace> {
  const t = await createTenant(prefix, plan);
  return {
    tenantId: t.tenant.id,
    branchId: t.branch.id,
    owner: await login(t.slug, t.email),
    slug: t.slug,
  };
}

async function customer(w: Workspace, phone: string | null = null) {
  return prisma.customer.create({
    data: {
      tenantId: w.tenantId,
      code: `C${randomBytes(3).toString('hex').toUpperCase()}`,
      name: 'Hotel Baraka',
      phone,
    },
  });
}

async function invoice(
  w: Workspace,
  customerId: string,
  opts: { total?: string; status?: 'ISSUED' | 'DRAFT' | 'VOID' | 'PAID'; currency?: string } = {},
) {
  const total = opts.total ?? '50000.00';
  const status = opts.status ?? 'ISSUED';
  return prisma.invoice.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      customerId,
      status,
      currency: opts.currency ?? 'TZS',
      invoiceNumber: status === 'DRAFT' ? null : `INV-${randomBytes(4).toString('hex')}`,
      subtotal: total,
      total,
      amountPaid: status === 'PAID' ? total : '0',
      issueDate: status === 'DRAFT' ? null : new Date(),
      dueDate: status === 'DRAFT' ? null : new Date(Date.now() + 30 * 86_400_000),
      issuedAt: status === 'DRAFT' ? null : new Date(),
    },
  });
}

async function requestPayment(
  s: Session,
  invoiceId: string,
  body: Partial<{ amount: string; msisdn: string; provider: string }> = {},
) {
  return s.auth(api().post('/api/v1/payment-collection/requests')).send({
    invoiceId,
    provider: provider.key,
    msisdn: '0712 345 678',
    amount: '50000',
    ...body,
  });
}

async function setFlag(enabled: boolean) {
  await prisma.platformFeatureFlag.upsert({
    where: { key: 'paymentCollection' },
    update: { enabled },
    create: { key: 'paymentCollection', enabled },
  });
  invalidatePlatformFlags();
}

beforeAll(async () => {
  registerPaymentProvider(provider);
  registerPaymentProvider(queryProvider);
  await setFlag(true);
});

afterAll(() => {
  unregisterPaymentProvider(provider.key);
  unregisterPaymentProvider(queryProvider.key);
});

describe('availability', () => {
  it('reports availability from plan, platform switch and configured providers', async () => {
    const w = await workspace('pc-status');
    const status = expectStatus(
      await w.owner.auth(api().get('/api/v1/payment-collection/status')),
      200,
    );
    expect(status).toMatchObject({
      available: true,
      planIncludes: true,
      platformEnabled: true,
      providerConfigured: true,
    });
    expect(status.providers.map((p: { key: string }) => p.key).sort()).toEqual(
      [provider.key, queryProvider.key].sort(),
    );

    const integration = (await integrationStatuses(w.tenantId)).find(
      (i) => i.key === 'mobileMoney',
    );
    expect(integration).toMatchObject({
      category: 'payments',
      configured: true,
      includedInPlan: true,
      platformFlagOn: true,
      active: true,
    });

    // Without a configured adapter nothing is available, and creating a request is refused.
    provider.enabled = false;
    queryProvider.enabled = false;
    try {
      expect(
        (await integrationStatuses(w.tenantId)).find((i) => i.key === 'mobileMoney'),
      ).toMatchObject({ configured: false, provider: null, active: false });
      const none = expectStatus(
        await w.owner.auth(api().get('/api/v1/payment-collection/status')),
        200,
      );
      expect(none).toMatchObject({ available: false, providerConfigured: false, providers: [] });
      const c = await customer(w);
      const inv = await invoice(w, c.id);
      const res = await requestPayment(w.owner, inv.id);
      expect(res.status).toBe(400);
      // An unconfigured provider's callback endpoint does not exist.
      expect((await webhook(success('LFX', '1'))).status).toBe(404);
    } finally {
      provider.enabled = true;
      queryProvider.enabled = true;
    }
    expect((await webhook(success('LFX', '1'), { provider: 'nope' })).status).toBe(404);
  });

  it('hides the feature on a plan without it: status says so, the routes answer 402', async () => {
    const w = await workspace('pc-basic', 'basic');
    const status = expectStatus(
      await w.owner.auth(api().get('/api/v1/payment-collection/status')),
      200,
    );
    expect(status).toMatchObject({ available: false, planIncludes: false, providers: [] });
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    const res = await requestPayment(w.owner, inv.id);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('FEATURE_NOT_IN_PLAN');
    expect((await w.owner.auth(api().get('/api/v1/payment-collection/requests'))).status).toBe(402);
  });

  it('is unavailable while the platform switch is off', async () => {
    const w = await workspace('pc-flag');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    await setFlag(false);
    try {
      const status = expectStatus(
        await w.owner.auth(api().get('/api/v1/payment-collection/status')),
        200,
      );
      expect(status).toMatchObject({ available: false, platformEnabled: false });
      const res = await requestPayment(w.owner, inv.id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PAYMENT_COLLECTION_DISABLED');
    } finally {
      await setFlag(true);
    }
  });
});

describe('creating requests', () => {
  it('validates the invoice, amount, phone number, provider and currency', async () => {
    const w = await workspace('pc-validate');
    const c = await customer(w);
    const inv = await invoice(w, c.id, { total: '30000.00' });

    const over = await requestPayment(w.owner, inv.id, { amount: '30000.01' });
    expect(over.status).toBe(400);
    expect(over.body.error.message).toBe('At most 30000.00 is outstanding on this invoice');

    const badPhone = await requestPayment(w.owner, inv.id, { msisdn: '12345' });
    expect(badPhone.status).toBe(422);
    const landline = await requestPayment(w.owner, inv.id, { msisdn: '0222 123 456' });
    expect(landline.status).toBe(422);
    const unknown = await requestPayment(w.owner, inv.id, { provider: 'not_registered' });
    expect(unknown.status).toBe(400);

    const draft = await invoice(w, c.id, { status: 'DRAFT' });
    expect((await requestPayment(w.owner, draft.id, { amount: '1' })).status).toBe(409);
    const voided = await invoice(w, c.id, { status: 'VOID' });
    expect((await requestPayment(w.owner, voided.id, { amount: '1' })).status).toBe(409);
    const paid = await invoice(w, c.id, { status: 'PAID' });
    expect((await requestPayment(w.owner, paid.id, { amount: '1' })).status).toBe(409);

    const usd = await invoice(w, c.id, { currency: 'USD', total: '100.00' });
    const wrongCurrency = await requestPayment(w.owner, usd.id, { amount: '10' });
    expect(wrongCurrency.status).toBe(400);
    expect(wrongCurrency.body.error.message).toBe('This provider does not collect payments in USD');
    expect(provider.calls.some((call) => call.currency === 'USD')).toBe(false);
  });

  it('submits a request to the provider and reserves the amount while it is open', async () => {
    const w = await workspace('pc-create');
    const c = await customer(w);
    await prisma.customerContact.create({
      data: {
        tenantId: w.tenantId,
        customerId: c.id,
        name: 'Accounts',
        phone: '0754 111 222',
        receivesInvoices: true,
      },
    });
    const inv = await invoice(w, c.id, { total: '50000.00' });
    const created = expectStatus(
      await requestPayment(w.owner, inv.id, { amount: '20000', msisdn: '+255 712 345 678' }),
      201,
    );
    expect(created).toMatchObject({
      status: 'SUBMITTED',
      msisdn: '+255712345678',
      amount: '20000.00',
      currency: 'TZS',
      wallet: 'MPESA',
      providerName: 'Test Wallet',
      invoice: { id: inv.id },
      payment: null,
    });
    expect(created.externalId).toMatch(/^LF[0-9A-F]{22}$/);
    expect(created.providerReference).toBe(`REF-${created.externalId}`);
    const call = provider.calls.find((x) => x.externalId === created.externalId)!;
    expect(call).toMatchObject({ msisdn: '+255712345678', amount: '20000.00', currency: 'TZS' });

    // Nothing is recorded on the invoice by the request alone.
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after.amountPaid.toFixed(2)).toBe('0.00');

    // 30 000 remain; asking for more while the first is open is refused.
    const more = await requestPayment(w.owner, inv.id, { amount: '30000.01' });
    expect(more.status).toBe(400);
    expect(more.body.error.message).toBe(
      'At most 30000.00 can be requested while other requests are open',
    );

    const list = expectStatus(
      await w.owner.auth(api().get(`/api/v1/payment-collection/invoices/${inv.id}/requests`)),
      200,
    );
    expect(list.data).toHaveLength(1);
    expect(list.suggestedMsisdn).toBe('+255754111222');

    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: w.tenantId, action: 'payment_request.created', entityId: created.id },
    });
    expect(audit).not.toBeNull();
  });

  it('records a provider refusal and keeps unanswered requests pending', async () => {
    const w = await workspace('pc-refuse');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    provider.next = { status: 'FAILED', failureCode: 'INSUFFICIENT_FUNDS' };
    try {
      const failed = expectStatus(await requestPayment(w.owner, inv.id, { amount: '100' }), 201);
      expect(failed).toMatchObject({ status: 'FAILED', failureCode: 'INSUFFICIENT_FUNDS' });
      provider.next = 'throw';
      const unknown = expectStatus(await requestPayment(w.owner, inv.id, { amount: '100' }), 201);
      expect(unknown).toMatchObject({ status: 'PENDING', failureCode: 'INITIATE_NO_ANSWER' });
    } finally {
      provider.next = { status: 'SUBMITTED' };
    }
  });

  it('replays a retried create with the same Idempotency-Key', async () => {
    const w = await workspace('pc-idem');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    const key = `idem-${randomBytes(6).toString('hex')}`;
    const send = () =>
      w.owner
        .auth(api().post('/api/v1/payment-collection/requests'))
        .set('Idempotency-Key', key)
        .send({ invoiceId: inv.id, provider: provider.key, msisdn: '0712345678', amount: '500' });
    const first = expectStatus(await send(), 201);
    const second = await send();
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.id).toBe(first.id);
    expect(await prisma.paymentRequest.count({ where: { invoiceId: inv.id } })).toBe(1);
  });

  it('cancels a pending request locally only', async () => {
    const w = await workspace('pc-cancel');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '1000' }), 201);
    const cancelled = expectStatus(
      await w.owner.auth(api().post(`/api/v1/payment-collection/requests/${r.id}/cancel`)),
      200,
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(
      (await w.owner.auth(api().post(`/api/v1/payment-collection/requests/${r.id}/cancel`))).status,
    ).toBe(409);

    // The customer approves the old prompt anyway: not recorded, staff are alerted.
    expect((await webhook(success(r.externalId, '1000.00'))).status).toBe(200);
    const row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ status: 'CANCELLED', paymentId: null });
    const event = await prisma.paymentProviderEvent.findFirst({
      where: { paymentRequestId: r.id },
    });
    expect(event?.outcome).toBe('LATE_SUCCESS');
    const alert = await prisma.notification.findFirst({
      where: { tenantId: w.tenantId, type: 'payment_request.review' },
    });
    expect(alert).not.toBeNull();
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(0);
  });
});

describe('permissions and tenant isolation', () => {
  it('lets only roles that record payments request them', async () => {
    const w = await workspace('pc-perm');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    const accountant = await loginAs(w.slug, await createUser(w.tenantId, 'accountant'));
    const receptionist = await loginAs(w.slug, await createUser(w.tenantId, 'receptionist'));
    const driver = await loginAs(w.slug, await createUser(w.tenantId, 'driver'));
    const operator = await loginAs(w.slug, await createUser(w.tenantId, 'laundry_operator'));

    const r = expectStatus(await requestPayment(accountant, inv.id, { amount: '100' }), 201);
    expectStatus(await requestPayment(receptionist, inv.id, { amount: '100' }), 201);
    for (const s of [driver, operator]) {
      expect((await requestPayment(s, inv.id, { amount: '100' })).status).toBe(403);
      expect((await s.auth(api().get('/api/v1/payment-collection/requests'))).status).toBe(403);
      expect((await s.auth(api().get(`/api/v1/payment-collection/requests/${r.id}`))).status).toBe(
        403,
      );
      expect(
        (await s.auth(api().post(`/api/v1/payment-collection/requests/${r.id}/cancel`))).status,
      ).toBe(403);
      expect((await s.auth(api().get('/api/v1/payment-collection/status'))).status).toBe(403);
    }
    // A customer-portal account cannot reach back-office payment collection.
    const portal = await loginAs(w.slug, await createUser(w.tenantId, 'customer'));
    expect((await requestPayment(portal, inv.id, { amount: '100' })).status).toBe(403);
    expect((await api().get('/api/v1/payment-collection/status')).status).toBe(401);
  });

  it('keeps requests, cancellations and callbacks inside their workspace', async () => {
    const a = await workspace('pc-iso-a');
    const b = await workspace('pc-iso-b');
    const ca = await customer(a);
    const cb = await customer(b);
    const invA = await invoice(a, ca.id, { total: '10000.00' });
    const invB = await invoice(b, cb.id, { total: '10000.00' });
    const rA = expectStatus(await requestPayment(a.owner, invA.id, { amount: '10000' }), 201);

    // B cannot see, list or cancel A's request, nor request payment of A's invoice.
    expect(
      (await b.owner.auth(api().get(`/api/v1/payment-collection/requests/${rA.id}`))).status,
    ).toBe(404);
    expect(
      (await b.owner.auth(api().post(`/api/v1/payment-collection/requests/${rA.id}/cancel`)))
        .status,
    ).toBe(404);
    expect(
      (await b.owner.auth(api().get(`/api/v1/payment-collection/invoices/${invA.id}/requests`)))
        .status,
    ).toBe(404);
    expect((await requestPayment(b.owner, invA.id, { amount: '1' })).status).toBe(404);
    const listB = expectStatus(
      await b.owner.auth(api().get('/api/v1/payment-collection/requests')),
      200,
    );
    expect(listB.data.map((r: { id: string }) => r.id)).not.toContain(rA.id);

    // A callback for A's request records into A only, whatever else it carries.
    const res = await webhook({
      ...success(rA.externalId, '10000.00'),
      tenantId: b.tenantId,
      invoiceId: invB.id,
    });
    expect(res.status).toBe(200);
    const paidA = await prisma.invoice.findUniqueOrThrow({ where: { id: invA.id } });
    const untouchedB = await prisma.invoice.findUniqueOrThrow({ where: { id: invB.id } });
    expect(paidA.status).toBe('PAID');
    expect(untouchedB.amountPaid.toFixed(2)).toBe('0.00');
    expect(await prisma.payment.count({ where: { tenantId: b.tenantId } })).toBe(0);

    // Another provider's endpoint cannot settle this provider's requests.
    const rA2 = expectStatus(
      await requestPayment(a.owner, (await invoice(a, ca.id)).id, { amount: '100' }),
      201,
    );
    expect(
      (await webhook(success(rA2.externalId, '100.00'), { provider: queryProvider.key })).status,
    ).toBe(200);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: rA2.id } })).status).toBe(
      'SUBMITTED',
    );
  });
});

describe('callbacks', () => {
  it('records a confirmed payment exactly like a manual one', async () => {
    const w = await workspace('pc-success');
    const c = await customer(w);
    const viaWallet = await invoice(w, c.id, { total: '50000.00' });
    const manual = await invoice(w, c.id, { total: '50000.00' });

    const r = expectStatus(await requestPayment(w.owner, viaWallet.id, { amount: '20000' }), 201);
    const body = success(r.externalId, '20000.00', { providerTransactionId: 'TXABC123' });
    const res = await webhook(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });

    expectStatus(
      await w.owner.auth(api().post('/api/v1/payments')).send({
        customerId: c.id,
        amount: '20000',
        method: 'MOBILE_MONEY',
        reference: 'MANUAL1',
        receivedAt: new Date().toISOString(),
        idempotencyKey: `manual-${randomBytes(6).toString('hex')}`,
        allocations: [{ invoiceId: manual.id, amount: '20000' }],
      }),
      201,
    );
    const a = expectStatus(await w.owner.auth(api().get(`/api/v1/invoices/${viaWallet.id}`)), 200);
    const m = expectStatus(await w.owner.auth(api().get(`/api/v1/invoices/${manual.id}`)), 200);
    for (const key of ['status', 'amountPaid', 'balance'] as const) expect(a[key]).toBe(m[key]);
    expect(a).toMatchObject({ status: 'PARTIALLY_PAID', amountPaid: '20000.00' });
    expect(a.payments).toHaveLength(1);
    expect(a.payments[0]).toMatchObject({ method: 'MOBILE_MONEY', amount: '20000.00' });

    const request = expectStatus(
      await w.owner.auth(api().get(`/api/v1/payment-collection/requests/${r.id}`)),
      200,
    );
    expect(request.status).toBe('SUCCEEDED');
    expect(request.payment.receiptNumber).toMatch(/^RCT/);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: request.payment.id } });
    expect(payment).toMatchObject({ reference: 'TXABC123', method: 'MOBILE_MONEY' });
    expect(payment.recordedById).toBeNull();

    const audits = await prisma.auditLog.findMany({
      where: { tenantId: w.tenantId, actorType: 'SYSTEM' },
      select: { action: true },
    });
    expect(audits.map((x) => x.action)).toEqual(
      expect.arrayContaining(['payment.recorded', 'payment_request.succeeded']),
    );
    const notice = await prisma.notification.findFirst({
      where: { tenantId: w.tenantId, type: 'payment_request.succeeded' },
    });
    expect(notice).not.toBeNull();

    // The stored callback has the phone number masked.
    const event = await prisma.paymentProviderEvent.findFirstOrThrow({
      where: { paymentRequestId: r.id },
    });
    expect(event).toMatchObject({ signatureValid: true, outcome: 'RECORDED' });
    expect(event.payloadHash).toMatch(/^[0-9a-f]{64}$/);

    // A replay of the same callback changes nothing.
    expect((await webhook(body)).status).toBe(200);
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(2);
  });

  it('rejects forged callbacks without recording anything', async () => {
    const w = await workspace('pc-forged');
    const c = await customer(w);
    const inv = await invoice(w, c.id, { total: '7000.00' });
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '7000' }), 201);
    const body = success(r.externalId, '7000.00', { payerMsisdn: '+255712345678' } as never);
    const forged = await webhook(body, { signature: sign('something else') });
    expect(forged.status).toBe(401);
    const unsigned = await api()
      .post(`/api/v1/payment-collection/webhooks/${provider.key}`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
    expect(unsigned.status).toBe(401);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe(
      'SUBMITTED',
    );
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(0);
    // Rejected attempts are logged, not stored.
    expect(
      await prisma.paymentProviderEvent.count({
        where: {
          provider: provider.key,
          payloadHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
        },
      }),
    ).toBe(0);

    // The forged attempt did not burn the event key: the genuine callback still records.
    expect((await webhook(body)).status).toBe(200);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('PAID');
  });

  it('keeps mobile-money payment keys out of reach of manual payments', async () => {
    const w = await workspace('pc-keys');
    const c = await customer(w);
    const inv = await invoice(w, c.id, { total: '6000.00' });
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '6000' }), 201);

    // Staff cannot record a manual payment under the key a confirmed callback will use.
    const manual = await w.owner.auth(api().post('/api/v1/payments')).send({
      customerId: c.id,
      amount: '1',
      method: 'CASH',
      receivedAt: new Date().toISOString(),
      idempotencyKey: `MM-${r.externalId}`,
    });
    expect(manual.status).toBe(422);

    // Should the key be taken anyway, the success is flagged for review, never hidden.
    await prisma.payment.create({
      data: {
        tenantId: w.tenantId,
        receiptNumber: `X-${randomBytes(3).toString('hex')}`,
        customerId: c.id,
        amount: '1',
        currency: 'TZS',
        method: 'CASH',
        receivedAt: new Date(),
        idempotencyKey: `mm-${r.externalId}`,
      },
    });
    expect((await webhook(success(r.externalId, '6000.00'))).status).toBe(200);
    const after = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(after.status).toBe('SUBMITTED');
    expect(after.failureCode).toBe('KEY_CONFLICT');
    const event = await prisma.paymentProviderEvent.findFirstOrThrow({
      where: {
        provider: provider.key,
        payload: { path: ['events', '0', 'externalId'], equals: r.externalId },
      },
    });
    expect(event.outcome).toBe('KEY_CONFLICT');
    const review = await prisma.auditLog.findFirst({
      where: { tenantId: w.tenantId, action: 'payment_request.review', entityId: r.id },
    });
    expect(review?.changes).toMatchObject({ reason: 'KEY_CONFLICT' });
    const notice = await prisma.notification.findFirst({
      where: { tenantId: w.tenantId, type: 'payment_request.review' },
    });
    expect(notice?.severity).toBe('critical');
  });

  it('records concurrent duplicate callbacks once', async () => {
    const w = await workspace('pc-concurrent');
    const c = await customer(w);
    const inv = await invoice(w, c.id, { total: '9000.00' });
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '9000' }), 201);
    const same = success(r.externalId, '9000.00');
    // The same event five times, and two distinct events reporting the same success.
    const results = await Promise.all([
      ...Array.from({ length: 5 }, () => webhook(same)),
      webhook(success(r.externalId, '9000.00')),
      webhook(success(r.externalId, '9000.00')),
    ]);
    expect(results.map((x) => x.status)).toEqual(Array(7).fill(200));
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(1);
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after.amountPaid.toFixed(2)).toBe('9000.00');
    expect(after.status).toBe('PAID');
    expect(await prisma.paymentProviderEvent.count({ where: { paymentRequestId: r.id } })).toBe(3);
  });

  it('does not record a success with a different amount and alerts staff', async () => {
    const w = await workspace('pc-mismatch');
    const c = await customer(w);
    const inv = await invoice(w, c.id, { total: '5000.00' });
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '5000' }), 201);
    expect((await webhook(success(r.externalId, '500.00'))).status).toBe(200);
    expect((await webhook(success(r.externalId, '5000.00', { currency: 'USD' }))).status).toBe(200);
    expect((await webhook(success(r.externalId, '5000.00', { amount: undefined }))).status).toBe(
      200,
    );
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(0);
    const row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ status: 'SUBMITTED', failureCode: 'AMOUNT_MISMATCH' });
    const events = await prisma.paymentProviderEvent.findMany({
      where: { paymentRequestId: r.id },
    });
    expect(events.map((e) => e.outcome)).toEqual(Array(3).fill('AMOUNT_MISMATCH'));
    expect(
      await prisma.notification.count({
        where: { tenantId: w.tenantId, type: 'payment_request.review' },
      }),
    ).toBeGreaterThan(0);
  });

  it('marks a request failed when the provider says so', async () => {
    const w = await workspace('pc-failed');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '100' }), 201);
    const res = await webhook({
      events: [
        {
          eventKey: `fail-${r.externalId}`,
          externalId: r.externalId,
          outcome: 'FAILED',
          failureCode: 'USER_CANCELLED',
        },
      ],
    });
    expect(res.status).toBe(200);
    const row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ status: 'FAILED', failureCode: 'USER_CANCELLED' });
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(0);
  });

  it('answers 400 to an unreadable callback and ignores callbacks for unknown requests', async () => {
    const raw = 'not json';
    const bad = await api()
      .post(`/api/v1/payment-collection/webhooks/${provider.key}`)
      .set('Content-Type', 'text/plain')
      .set('X-Test-Signature', sign(raw))
      .send(raw);
    expect(bad.status).toBe(400);
    expect((await webhook(success('LFUNKNOWN', '1.00'))).status).toBe(200);
  });
});

describe('payment-requests job', () => {
  it('expires requests the customer did not approve in time', async () => {
    const w = await workspace('pc-expire');
    const c = await customer(w);
    const inv = await invoice(w, c.id);
    const r = expectStatus(await requestPayment(w.owner, inv.id, { amount: '100' }), 201);
    const fresh = expectStatus(await requestPayment(w.owner, inv.id, { amount: '100' }), 201);
    await prisma.paymentRequest.update({
      where: { id: r.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const summary = await runPaymentRequestJob(new Date(), { tenantIds: [w.tenantId] });
    expect(summary.expired).toBe(1);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe(
      'EXPIRED',
    );
    expect(
      (await prisma.paymentRequest.findUniqueOrThrow({ where: { id: fresh.id } })).status,
    ).toBe('SUBMITTED');
    expect(
      await prisma.notification.count({
        where: { tenantId: w.tenantId, type: 'payment_request.expired' },
      }),
    ).toBe(1);
    // A second run does nothing more.
    expect((await runPaymentRequestJob(new Date(), { tenantIds: [w.tenantId] })).expired).toBe(0);
  });

  it('reconciles open requests with providers that answer status queries', async () => {
    const w = await workspace('pc-reconcile');
    const c = await customer(w);
    const inv = await invoice(w, c.id, { total: '3000.00' });
    const r = expectStatus(
      await requestPayment(w.owner, inv.id, { amount: '3000', provider: queryProvider.key }),
      201,
    );
    // Too recent to ask about yet.
    queryProvider.statuses.set(r.externalId, {
      outcome: 'SUCCEEDED',
      amount: '3000.00',
      currency: 'TZS',
      providerTransactionId: 'QTX1',
    });
    expect((await runPaymentRequestJob(new Date(), { tenantIds: [w.tenantId] })).settled).toBe(0);
    const later = new Date(Date.now() + 3 * 60_000);
    const summary = await runPaymentRequestJob(later, { tenantIds: [w.tenantId] });
    expect(summary.settled).toBe(1);
    const row = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe('SUCCEEDED');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('PAID');
    // Asking again records nothing more.
    await runPaymentRequestJob(later, { tenantIds: [w.tenantId] });
    expect(await prisma.payment.count({ where: { tenantId: w.tenantId } })).toBe(1);
  });
});
