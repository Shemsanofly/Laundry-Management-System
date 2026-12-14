/**
 * Customer messaging end to end: contact consent, workspace settings and their permissions and
 * plan gating, queueing on business events with every condition that blocks it, deduplication,
 * the sender job (success, failure, backoff, skips, crash recovery, concurrent runs), the message
 * log and retry, the integrations endpoint and tenant isolation.
 *
 * Providers are replaced through the registry's test hook (setChannelAdapter) with in-memory
 * adapters defined in this file; nothing is sent to a real provider.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ChannelSendError,
  UnconfiguredAdapter,
  type ChannelAdapter,
  type ChannelMessage,
} from '../src/integrations/messaging/channel.js';
import { AfricasTalkingSmsAdapter } from '../src/integrations/messaging/africastalking.js';
import { setChannelAdapter } from '../src/integrations/messaging/registry.js';
import { runReminders } from '../src/jobs/reminders.js';
import { logger } from '../src/lib/logger.js';
import { invalidatePlatformFlags } from '../src/lib/platform-flags.js';
import { prisma } from '../src/lib/prisma.js';
import {
  enqueueInvoiceMessage,
  enqueueOrderStatusMessage,
} from '../src/modules/messaging/messaging.service.js';
import {
  backoffMs,
  MAX_ATTEMPTS,
  purgeMessageBodies,
  runOutboundMessages,
} from '../src/modules/messaging/outbound.job.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import {
  advance,
  createOrder,
  expectStatus,
  seedOps,
  TO_READY,
  type OpsFixture,
} from './ops-fixtures.js';
import { createOperator, PLATFORM } from './platform-helpers.js';

type Behaviour = 'ok' | 'retryable' | 'permanent';

/** In-memory adapter: records what it was asked to send and answers as told. */
class RecordingAdapter implements ChannelAdapter {
  readonly configured = true;
  sent: ChannelMessage[] = [];
  behaviour: Behaviour = 'ok';
  delayMs = 0;
  constructor(
    readonly channel: 'SMS' | 'WHATSAPP',
    readonly provider: string,
  ) {}
  async send(m: ChannelMessage) {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.behaviour === 'retryable') throw new ChannelSendError('Provider busy', true, '500');
    if (this.behaviour === 'permanent') throw new ChannelSendError('Invalid number', false, '403');
    this.sent.push(m);
    return { providerMessageId: `pm-${this.sent.length}` };
  }
}

const sms = new RecordingAdapter('SMS', 'test-sms');
const whatsapp = new RecordingAdapter('WHATSAPP', 'test-whatsapp');

beforeAll(() => {
  setChannelAdapter('SMS', sms);
  setChannelAdapter('WHATSAPP', whatsapp);
});
afterAll(() => {
  setChannelAdapter('SMS', null);
  setChannelAdapter('WHATSAPP', null);
});

interface Workspace {
  tenantId: string;
  slug: string;
  name: string;
  branchId: string;
  owner: Session;
  f: OpsFixture;
  contactId: string;
}

let seq = 0;
async function workspace(prefix: string, plan = 'professional', enable = true): Promise<Workspace> {
  const t = await createTenant(prefix, plan);
  const owner = await login(t.slug, t.email);
  const f = await seedOps(owner, `M${++seq}`);
  const contact = expectStatus(
    await owner.auth(api().post(`/api/v1/customers/${f.customerId}/contacts`)).send({
      name: 'Asha Mussa',
      phone: '0712 345 678',
      isPrimary: true,
      smsOptIn: true,
      whatsappOptIn: true,
      locale: 'sw',
    }),
    201,
  );
  if (enable) {
    expectStatus(
      await owner
        .auth(api().patch('/api/v1/messaging/settings'))
        .send({ smsEnabled: true, whatsappEnabled: true }),
      200,
    );
  }
  return {
    tenantId: t.tenant.id,
    slug: t.slug,
    name: t.tenant.name,
    branchId: t.branch.id,
    owner,
    f,
    contactId: contact.id,
  };
}

const messagesOf = (tenantId: string) =>
  prisma.outboundMessage.findMany({
    where: { tenantId },
    orderBy: [{ createdAt: 'asc' }, { channel: 'asc' }],
  });

describe('contact consent', () => {
  it('records opt-ins, language and when consent changed, with an audit entry', async () => {
    const w = await workspace('msg-consent', 'professional', false);
    const c = await prisma.customerContact.findUniqueOrThrow({ where: { id: w.contactId } });
    expect(c).toMatchObject({ smsOptIn: true, whatsappOptIn: true, locale: 'sw' });
    expect(c.consentRecordedAt).toBeInstanceOf(Date);

    // A partial update leaves consent (and the other flags) untouched.
    const renamed = expectStatus(
      await w.owner
        .auth(api().patch(`/api/v1/customers/${w.f.customerId}/contacts/${w.contactId}`))
        .send({ name: 'Asha M.' }),
      200,
    );
    expect(renamed).toMatchObject({ smsOptIn: true, whatsappOptIn: true, isPrimary: true });
    expect(renamed.consentRecordedAt).toBe(c.consentRecordedAt!.toISOString());

    const withdrawn = expectStatus(
      await w.owner
        .auth(api().patch(`/api/v1/customers/${w.f.customerId}/contacts/${w.contactId}`))
        .send({ smsOptIn: false }),
      200,
    );
    expect(withdrawn.smsOptIn).toBe(false);
    expect(withdrawn.whatsappOptIn).toBe(true);
    expect(new Date(withdrawn.consentRecordedAt).getTime()).toBeGreaterThanOrEqual(
      c.consentRecordedAt!.getTime(),
    );
    const audits = await prisma.auditLog.findMany({
      where: { tenantId: w.tenantId, action: 'customer.contact_consent_changed' },
      orderBy: { id: 'asc' },
    });
    expect(audits).toHaveLength(2);
    expect(audits[1]!.changes).toMatchObject({ smsOptIn: { from: true, to: false } });

    const bad = await w.owner
      .auth(api().patch(`/api/v1/customers/${w.f.customerId}/contacts/${w.contactId}`))
      .send({ locale: 'fr' });
    expect(bad.status).toBe(422);
  });
});

describe('messaging settings', () => {
  it('lets the owner switch channels and events, with an audit entry', async () => {
    const w = await workspace('msg-settings', 'professional', false);
    const before = expectStatus(await w.owner.auth(api().get('/api/v1/messaging/settings')), 200);
    expect(before.channels.map((c: any) => [c.channel, c.enabled, c.configured])).toEqual([
      ['SMS', false, true],
      ['WHATSAPP', false, true],
    ]);
    expect(before.events).toHaveLength(7);

    const after = expectStatus(
      await w.owner
        .auth(api().patch('/api/v1/messaging/settings'))
        .send({ smsEnabled: true, events: ['order.ready', 'invoice.overdue'] }),
      200,
    );
    expect(after.channels[0]).toMatchObject({ channel: 'SMS', enabled: true, active: true });
    expect(after.events).toEqual(['order.ready', 'invoice.overdue']);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: w.tenantId, action: 'messaging.settings_updated' },
    });
    expect(audit?.changes).toMatchObject({ smsEnabled: { from: false, to: true } });

    const invalid = await w.owner
      .auth(api().patch('/api/v1/messaging/settings'))
      .send({ events: ['order.ready', 'order.ready'] });
    expect(invalid.status).toBe(422);
    const unknown = await w.owner
      .auth(api().patch('/api/v1/messaging/settings'))
      .send({ events: ['order.lost'] });
    expect(unknown.status).toBe(422);
  });

  it('enforces permissions: view for reading, edit for changing; portal accounts get nothing', async () => {
    const w = await workspace('msg-perm', 'professional', false);
    const manager = await createUser(w.tenantId, 'branch_manager', { branchIds: [w.branchId] });
    const m = await login(w.slug, manager.email);
    expect((await m.auth(api().get('/api/v1/messaging/settings'))).status).toBe(200);
    expect((await m.auth(api().get('/api/v1/tenant/integrations'))).status).toBe(200);
    expect(
      (await m.auth(api().patch('/api/v1/messaging/settings')).send({ smsEnabled: true })).status,
    ).toBe(403);

    const clerk = await createUser(w.tenantId, 'receptionist', { branchIds: [w.branchId] });
    const r = await login(w.slug, clerk.email);
    expect((await r.auth(api().get('/api/v1/messaging/settings'))).status).toBe(403);
    expect((await r.auth(api().get('/api/v1/messaging/messages'))).status).toBe(403);

    const portal = await createUser(w.tenantId, 'customer', { customerId: w.f.customerId });
    const p = await login(w.slug, portal.email);
    for (const path of ['/messaging/settings', '/messaging/messages', '/tenant/integrations']) {
      expect((await p.auth(api().get(`/api/v1${path}`))).status).toBe(403);
    }
    expect(
      (await p.auth(api().patch('/api/v1/messaging/settings')).send({ smsEnabled: true })).status,
    ).toBe(403);

    // A workspace token is not an operator token.
    expect((await w.owner.auth(api().get(`${PLATFORM}/tenants`))).status).toBe(401);
  });

  it('answers 402 when the plan lacks the channel and names the plans that include it', async () => {
    const w = await workspace('msg-basic', 'basic', false);
    const res = await w.owner
      .auth(api().patch('/api/v1/messaging/settings'))
      .send({ smsEnabled: true });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('FEATURE_NOT_IN_PLAN');
    const wa = await w.owner
      .auth(api().patch('/api/v1/messaging/settings'))
      .send({ whatsappEnabled: true });
    expect(wa.status).toBe(402);
    // Choosing events (or switching off) is still allowed.
    expectStatus(
      await w.owner
        .auth(api().patch('/api/v1/messaging/settings'))
        .send({ smsEnabled: false, events: ['order.ready'] }),
      200,
    );
    const s = expectStatus(await w.owner.auth(api().get('/api/v1/messaging/settings')), 200);
    expect(s.channels[0]).toMatchObject({
      includedInPlan: false,
      unavailableReason: 'NOT_IN_PLAN',
      active: false,
    });
    expect(s.channels[0].plansWithFeature.map((p: any) => p.code)).toContain('professional');
  });

  it('refuses to switch on a channel whose provider is not configured', async () => {
    const w = await workspace('msg-nocfg', 'professional', false);
    setChannelAdapter('SMS', new UnconfiguredAdapter('SMS', 'africastalking', 'not set'));
    try {
      const res = await w.owner
        .auth(api().patch('/api/v1/messaging/settings'))
        .send({ smsEnabled: true });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CHANNEL_NOT_CONFIGURED');
      const list = expectStatus(await w.owner.auth(api().get('/api/v1/tenant/integrations')), 200);
      expect(list.data.map((i: any) => i.key)).toEqual(
        expect.arrayContaining(['email', 'sms', 'whatsapp']),
      );
      expect(list.data.find((i: any) => i.key === 'sms')).toMatchObject({
        configured: false,
        enabledForWorkspace: false,
        includedInPlan: true,
        platformFlagOn: true,
        feature: 'smsMessages',
        platformFlag: 'outboundSms',
        active: false,
      });
    } finally {
      setChannelAdapter('SMS', sms);
    }
  });
});

describe('queueing customer messages', () => {
  let w: Workspace;
  let order: any;
  beforeAll(async () => {
    w = await workspace('msg-queue');
    order = await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
  });

  it('queues an SMS and a WhatsApp template when an order is received, in the contact language', async () => {
    const rows = await messagesOf(w.tenantId);
    expect(rows.map((r) => [r.channel, r.event, r.status])).toEqual([
      ['SMS', 'order.received', 'QUEUED'],
      ['WHATSAPP', 'order.received', 'QUEUED'],
    ]);
    const [smsRow, waRow] = rows;
    expect(smsRow).toMatchObject({
      recipient: '+255712345678',
      locale: 'sw',
      customerId: w.f.customerId,
      contactId: w.contactId,
      entityType: 'order',
      entityId: order.id,
      provider: 'test-sms',
      templateName: null,
    });
    expect(smsRow!.body).toContain(order.orderNumber);
    expect(smsRow!.body).toContain('tumepokea');
    expect(smsRow!.body.length).toBeLessThanOrEqual(160);
    expect(waRow).toMatchObject({
      templateName: 'linenflow_order_received',
      templateParams: [expect.any(String), order.orderNumber],
    });
  });

  it('never queues the same event twice for the same contact', async () => {
    expect(await enqueueOrderStatusMessage(w.tenantId, order.id, 'RECEIVED')).toBe(0);
    expect(await messagesOf(w.tenantId)).toHaveLength(2);
  });

  it('queues nothing unless every condition holds', async () => {
    const ready = () => enqueueOrderStatusMessage(w.tenantId, order.id, 'READY_FOR_DELIVERY');
    const settings = { where: { tenantId: w.tenantId } };

    // 1. Workspace switch off.
    await prisma.tenantSettings.update({
      ...settings,
      data: { smsEnabled: false, whatsappEnabled: false },
    });
    expect(await ready()).toBe(0);
    await prisma.tenantSettings.update({
      ...settings,
      data: { smsEnabled: true, whatsappEnabled: true },
    });

    // 1b. Event not chosen.
    await prisma.tenantSettings.update({
      ...settings,
      data: { customerMessageEvents: ['order.received'] },
    });
    expect(await ready()).toBe(0);
    await prisma.$executeRaw`UPDATE "TenantSettings" SET "customerMessageEvents" = NULL WHERE "tenantId" = ${w.tenantId}`;

    // 2. Plan feature removed for this workspace.
    const op = await createOperator();
    await prisma.tenantFeatureOverride.createMany({
      data: [
        { tenantId: w.tenantId, feature: 'smsMessages', enabled: false, setById: op.id },
        { tenantId: w.tenantId, feature: 'whatsappMessages', enabled: false, setById: op.id },
      ],
    });
    expect(await ready()).toBe(0);
    await prisma.tenantFeatureOverride.deleteMany({ where: { tenantId: w.tenantId } });

    // 3. Platform flags off (restored within this test).
    const flags = ['outboundSms', 'outboundWhatsapp'];
    const previous = await prisma.platformFeatureFlag.findMany({ where: { key: { in: flags } } });
    try {
      for (const key of flags) {
        await prisma.platformFeatureFlag.upsert({
          where: { key },
          update: { enabled: false },
          create: { key, enabled: false },
        });
      }
      invalidatePlatformFlags();
      expect(await ready()).toBe(0);
    } finally {
      for (const key of flags) {
        const p = previous.find((r) => r.key === key);
        if (p)
          await prisma.platformFeatureFlag.update({ where: { key }, data: { enabled: p.enabled } });
        else await prisma.platformFeatureFlag.deleteMany({ where: { key } });
      }
      invalidatePlatformFlags();
    }

    // 4. No consent (and no phone).
    await prisma.customerContact.update({
      where: { id: w.contactId },
      data: { smsOptIn: false, whatsappOptIn: false },
    });
    expect(await ready()).toBe(0);
    await prisma.customerContact.update({
      where: { id: w.contactId },
      data: { smsOptIn: true, whatsappOptIn: true, phone: null },
    });
    expect(await ready()).toBe(0);
    await prisma.customerContact.update({
      where: { id: w.contactId },
      data: { phone: '+255712345678' },
    });

    // 5. Provider not configured.
    setChannelAdapter('SMS', new UnconfiguredAdapter('SMS', 'africastalking', 'not set'));
    setChannelAdapter('WHATSAPP', new UnconfiguredAdapter('WHATSAPP', 'whatsapp_cloud', 'not set'));
    expect(await ready()).toBe(0);
    setChannelAdapter('SMS', sms);
    setChannelAdapter('WHATSAPP', whatsapp);

    // Everything holds: both channels.
    expect(await ready()).toBe(2);
    expect(await messagesOf(w.tenantId)).toHaveLength(4);
  });

  it('only queues the channels a contact opted in to', async () => {
    await prisma.customerContact.update({
      where: { id: w.contactId },
      data: { whatsappOptIn: false },
    });
    expect(await enqueueOrderStatusMessage(w.tenantId, order.id, 'OUT_FOR_DELIVERY')).toBe(1);
    const last = await prisma.outboundMessage.findFirstOrThrow({
      where: { tenantId: w.tenantId, event: 'order.out_for_delivery' },
    });
    expect(last.channel).toBe('SMS');
    await prisma.customerContact.update({
      where: { id: w.contactId },
      data: { whatsappOptIn: true },
    });
  });

  it('queues on order transitions made through the API', async () => {
    await advance(w.owner, order.id, TO_READY);
    // order.ready was already queued above: deduplicated, nothing new.
    expect(
      await prisma.outboundMessage.count({ where: { tenantId: w.tenantId, event: 'order.ready' } }),
    ).toBe(2);
    const scheduled = await createOrder(w.owner, w.f, w.branchId);
    const rows = await prisma.outboundMessage.findMany({
      where: { tenantId: w.tenantId, entityId: scheduled.id },
    });
    expect(rows.map((r) => r.event)).toEqual(['collection.scheduled', 'collection.scheduled']);
  });

  it('queues invoice messages for billing contacts, and overdue reminders once per period', async () => {
    const inv = await prisma.invoice.create({
      data: {
        tenantId: w.tenantId,
        branchId: w.branchId,
        customerId: w.f.customerId,
        invoiceNumber: `INV-T-${seq}`,
        status: 'ISSUED',
        currency: 'TZS',
        issueDate: new Date('2026-01-01'),
        dueDate: new Date('2026-01-31'),
        total: '150000',
        amountPaid: '50000',
      },
    });
    expect(await enqueueInvoiceMessage(w.tenantId, inv.id, 'invoice.issued')).toBe(2);
    const issued = await prisma.outboundMessage.findFirstOrThrow({
      where: { tenantId: w.tenantId, entityId: inv.id, channel: 'SMS' },
    });
    expect(issued.body).toContain('TZS 150,000');
    expect(issued.body).toContain('31/01/2026');

    // A contact that is neither primary nor receives invoices gets no invoice messages.
    await prisma.customerContact.create({
      data: {
        tenantId: w.tenantId,
        customerId: w.f.customerId,
        name: 'Ops desk',
        phone: '+255754000111',
        smsOptIn: true,
      },
    });
    await runReminders(new Date('2026-02-05T09:00:00Z'), { tenantIds: [w.tenantId], purge: false });
    await runReminders(new Date('2026-02-05T10:00:00Z'), { tenantIds: [w.tenantId], purge: false });
    const overdue = await prisma.outboundMessage.findMany({
      where: { tenantId: w.tenantId, entityId: inv.id, event: 'invoice.overdue' },
    });
    expect(overdue.map((r) => r.recipient)).toEqual(['+255712345678', '+255712345678']);
    expect(overdue.find((r) => r.channel === 'SMS')!.body).toContain('TZS 100,000');
  });
});

describe('the sender job', () => {
  it('sends queued messages and records the provider id', async () => {
    const w = await workspace('msg-send');
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    sms.sent = [];
    whatsapp.sent = [];
    const s = await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false });
    expect(s).toMatchObject({ sent: 2, failed: 0, retrying: 0, skipped: 0 });
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]).toMatchObject({ to: '+255712345678', template: null });
    expect(whatsapp.sent[0]!.template).toMatchObject({
      name: 'linenflow_order_received',
      language: 'sw',
    });
    const rows = await messagesOf(w.tenantId);
    for (const r of rows) {
      expect(r.status).toBe('SENT');
      expect(r.sentAt).toBeInstanceOf(Date);
      expect(r.providerMessageId).toMatch(/^pm-/);
      expect(r.attempts).toBe(1);
    }
    // Nothing left to do.
    expect(
      (await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false })).sent,
    ).toBe(0);
  });

  it('retries retryable failures with backoff up to the limit, and not permanent ones', async () => {
    const w = await workspace('msg-retry');
    await prisma.tenantSettings.update({
      where: { tenantId: w.tenantId },
      data: { whatsappEnabled: false },
    });
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    const id = (await messagesOf(w.tenantId))[0]!.id;
    sms.behaviour = 'retryable';
    try {
      let now = new Date();
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        await runOutboundMessages(now, { tenantIds: [w.tenantId], purge: false });
        const m = await prisma.outboundMessage.findUniqueOrThrow({ where: { id } });
        expect(m.status).toBe('FAILED');
        expect(m.attempts).toBe(attempt);
        expect(m.error).toBe('Provider busy');
        if (attempt < MAX_ATTEMPTS) {
          expect(m.nextAttemptAt!.getTime()).toBe(now.getTime() + backoffMs(attempt));
          // Not due yet: a run a second later does nothing.
          await runOutboundMessages(new Date(now.getTime() + 1000), {
            tenantIds: [w.tenantId],
            purge: false,
          });
          expect((await prisma.outboundMessage.findUniqueOrThrow({ where: { id } })).attempts).toBe(
            attempt,
          );
          now = new Date(m.nextAttemptAt!.getTime() + 1000);
        } else {
          expect(m.nextAttemptAt).toBeNull();
        }
      }
      expect(backoffMs(1)).toBe(2 * 60_000);
      expect(backoffMs(4)).toBe(128 * 60_000);

      // A permanent failure is not retried.
      sms.behaviour = 'permanent';
      const order2 = await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
      await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false });
      const m2 = await prisma.outboundMessage.findFirstOrThrow({
        where: { tenantId: w.tenantId, entityId: order2.id },
      });
      expect(m2).toMatchObject({ status: 'FAILED', attempts: 1, nextAttemptAt: null });
    } finally {
      sms.behaviour = 'ok';
    }
  });

  it('skips messages whose channel or consent went away before sending', async () => {
    const w = await workspace('msg-skip');
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    await prisma.tenantSettings.update({
      where: { tenantId: w.tenantId },
      data: { whatsappEnabled: false },
    });
    await prisma.customerContact.update({ where: { id: w.contactId }, data: { smsOptIn: false } });
    sms.sent = [];
    whatsapp.sent = [];
    const s = await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false });
    expect(s.skipped).toBe(2);
    expect(sms.sent.length + whatsapp.sent.length).toBe(0);
    const rows = await messagesOf(w.tenantId);
    expect(rows.map((r) => [r.channel, r.status, r.error])).toEqual([
      ['SMS', 'SKIPPED', 'NO_CONSENT'],
      ['WHATSAPP', 'SKIPPED', 'CHANNEL_OFF'],
    ]);
  });

  it('re-queues messages a crashed run left in SENDING, and expires old ones', async () => {
    const w = await workspace('msg-stale');
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    const [a, b] = await messagesOf(w.tenantId);
    await prisma.$executeRaw`UPDATE "OutboundMessage" SET "status" = 'SENDING', "attempts" = 1, "updatedAt" = now() - interval '11 minutes' WHERE "id" = ${a!.id}`;
    await prisma.$executeRaw`UPDATE "OutboundMessage" SET "createdAt" = now() - interval '25 hours' WHERE "id" = ${b!.id}`;
    const s = await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false });
    expect(s).toMatchObject({ requeued: 1, expired: 1, sent: 1 });
    const after = await prisma.outboundMessage.findMany({
      where: { id: { in: [a!.id, b!.id] } },
      orderBy: { createdAt: 'desc' },
    });
    expect(after.map((m) => [m.status, m.error])).toEqual([
      ['SENT', null],
      ['SKIPPED', 'EXPIRED'],
    ]);
    expect(after[0]!.attempts).toBe(2);
  });

  it('never sends a message twice when two runs overlap', async () => {
    const w = await workspace('msg-race');
    for (let i = 0; i < 4; i++) {
      await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    }
    const queued = await messagesOf(w.tenantId);
    expect(queued).toHaveLength(8);
    sms.sent = [];
    whatsapp.sent = [];
    sms.delayMs = 15;
    whatsapp.delayMs = 15;
    try {
      const opts = { tenantIds: [w.tenantId], purge: false };
      const [r1, r2] = await Promise.all([
        runOutboundMessages(new Date(), opts),
        runOutboundMessages(new Date(), opts),
      ]);
      expect(r1.sent + r2.sent).toBe(8);
    } finally {
      sms.delayMs = 0;
      whatsapp.delayMs = 0;
    }
    expect(sms.sent.length + whatsapp.sent.length).toBe(8);
    const rows = await messagesOf(w.tenantId);
    expect(rows.every((r) => r.status === 'SENT' && r.attempts === 1)).toBe(true);
  });

  it('erases message text after the retention period but keeps the metadata', async () => {
    const w = await workspace('msg-purge');
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false });
    const [a] = await messagesOf(w.tenantId);
    await prisma.$executeRaw`UPDATE "OutboundMessage" SET "createdAt" = now() - interval '91 days' WHERE "tenantId" = ${w.tenantId}`;
    expect(await purgeMessageBodies()).toBeGreaterThanOrEqual(2);
    const m = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: a!.id } });
    expect(m).toMatchObject({
      body: '',
      templateParams: null,
      status: 'SENT',
      event: 'order.received',
    });
    expect(m.recipient).toBe('+2557*****678');
  });

  it('never logs provider keys or full phone numbers', async () => {
    const key = 'atsk_never_logged_9876543210';
    const w = await workspace('msg-logs');
    await prisma.tenantSettings.update({
      where: { tenantId: w.tenantId },
      data: { whatsappEnabled: false },
    });
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    await createOrder(w.owner, w.f, w.branchId, { initialStatus: 'RECEIVED' });
    let call = 0;
    const real = new AfricasTalkingSmsAdapter(
      { username: 'sandbox', apiKey: key, environment: 'sandbox' },
      async () => {
        call += 1;
        return call === 1
          ? new Response(
              JSON.stringify({
                SMSMessageData: {
                  Recipients: [{ statusCode: 101, number: '+255712345678', messageId: 'AT-1' }],
                },
              }),
              { status: 201 },
            )
          : new Response(JSON.stringify({ error: 'Invalid number +255712345678' }), {
              status: 400,
            });
      },
    );
    setChannelAdapter('SMS', real);
    const spies = (['info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(logger, level),
    );
    try {
      const s = await runOutboundMessages(new Date(), { tenantIds: [w.tenantId], purge: false });
      expect(s.sent).toBe(1);
      expect(s.failed).toBe(1);
      const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
      expect(logged).toContain('+2557*****678');
      expect(logged).not.toContain(key);
      expect(logged).not.toContain('255712345678');
      const stored = JSON.stringify(await messagesOf(w.tenantId));
      expect(stored).not.toContain(key);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
      setChannelAdapter('SMS', sms);
    }
  });
});

describe('message log and retry', () => {
  let a: Workspace;
  let b: Workspace;
  let failedId: string;
  beforeAll(async () => {
    a = await workspace('msg-log-a');
    b = await workspace('msg-log-b');
    await createOrder(a.owner, a.f, a.branchId, { initialStatus: 'RECEIVED' });
    sms.behaviour = 'permanent';
    try {
      await runOutboundMessages(new Date(), { tenantIds: [a.tenantId], purge: false });
    } finally {
      sms.behaviour = 'ok';
    }
    failedId = (await prisma.outboundMessage.findFirstOrThrow({
      where: { tenantId: a.tenantId, channel: 'SMS' },
    }))!.id;
  });

  it('lists messages with filters and masked numbers', async () => {
    const all = expectStatus(await a.owner.auth(api().get('/api/v1/messaging/messages')), 200);
    expect(all.meta.total).toBe(2);
    expect(all.data[0].recipient).toBe('+2557*****678');
    expect(all.data[0].customer).toMatchObject({ id: a.f.customerId });
    expect(all.data[0].contact).toMatchObject({ id: a.contactId, name: 'Asha Mussa' });

    const q = (query: string) =>
      a.owner
        .auth(api().get(`/api/v1/messaging/messages?${query}`))
        .then((r) => expectStatus(r, 200));
    expect((await q('status=FAILED')).data.map((m: any) => m.id)).toEqual([failedId]);
    expect((await q('channel=WHATSAPP')).data).toHaveLength(1);
    expect((await q('event=order.received')).meta.total).toBe(2);
    expect((await q('event=invoice.issued')).meta.total).toBe(0);
    expect((await q('recipient=5678')).meta.total).toBe(2);
    expect((await q('recipient=9999')).meta.total).toBe(0);
    expect(
      (await q(`from=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)).meta
        .total,
    ).toBe(0);
    expect((await a.owner.auth(api().get('/api/v1/messaging/messages?recipient=abc'))).status).toBe(
      422,
    );

    const detail = expectStatus(
      await a.owner.auth(api().get(`/api/v1/messaging/messages/${failedId}`)),
      200,
    );
    expect(detail).toMatchObject({ status: 'FAILED', error: 'Invalid number', attempts: 1 });
    expect(detail.body).toContain('tumepokea');
  });

  it('keeps each workspace to its own log', async () => {
    const other = expectStatus(await b.owner.auth(api().get('/api/v1/messaging/messages')), 200);
    expect(other.data.map((m: any) => m.id)).not.toContain(failedId);
    expect((await b.owner.auth(api().get(`/api/v1/messaging/messages/${failedId}`))).status).toBe(
      404,
    );
    expect(
      (await b.owner.auth(api().post(`/api/v1/messaging/messages/${failedId}/retry`))).status,
    ).toBe(404);
    expect(
      (await prisma.outboundMessage.findUniqueOrThrow({ where: { id: failedId } })).status,
    ).toBe('FAILED');
  });

  it('retries a failed message for settings editors only', async () => {
    const manager = await createUser(a.tenantId, 'branch_manager', { branchIds: [a.branchId] });
    const m = await login(a.slug, manager.email);
    expect((await m.auth(api().post(`/api/v1/messaging/messages/${failedId}/retry`))).status).toBe(
      403,
    );
    const portal = await createUser(a.tenantId, 'customer', { customerId: a.f.customerId });
    const p = await login(a.slug, portal.email);
    expect((await p.auth(api().post(`/api/v1/messaging/messages/${failedId}/retry`))).status).toBe(
      403,
    );
    expect((await p.auth(api().get(`/api/v1/messaging/messages/${failedId}`))).status).toBe(403);

    const retried = expectStatus(
      await a.owner.auth(api().post(`/api/v1/messaging/messages/${failedId}/retry`)),
      200,
    );
    expect(retried).toMatchObject({ status: 'QUEUED', attempts: 0, error: null });
    expect(
      await prisma.auditLog.count({
        where: { tenantId: a.tenantId, action: 'messaging.message_retried', entityId: failedId },
      }),
    ).toBe(1);
    // Only failed messages can be retried.
    const again = await a.owner.auth(api().post(`/api/v1/messaging/messages/${failedId}/retry`));
    expect(again.status).toBe(409);
    await runOutboundMessages(new Date(), { tenantIds: [a.tenantId], purge: false });
    expect(
      (await prisma.outboundMessage.findUniqueOrThrow({ where: { id: failedId } })).status,
    ).toBe('SENT');
  });

  it('answers 402 on retry when the plan no longer includes the channel', async () => {
    const w = await workspace('msg-retry-basic', 'basic', false);
    const m = await prisma.outboundMessage.create({
      data: {
        tenantId: w.tenantId,
        channel: 'SMS',
        recipient: '+255712345678',
        event: 'order.ready',
        locale: 'en',
        body: 'x',
        status: 'FAILED',
        attempts: 1,
      },
    });
    const res = await w.owner.auth(api().post(`/api/v1/messaging/messages/${m.id}/retry`));
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('FEATURE_NOT_IN_PLAN');
  });
});
