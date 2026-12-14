/**
 * Platform console, money: plans, subscription changes, recorded payments (record, void, period
 * recomputation, optimistic concurrency), revenue per currency and the lifecycle job.
 */
import { randomBytes } from 'node:crypto';
import { subscriptionAccess, SUBSCRIPTION_GRACE_DAYS } from '@linenflow/shared';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { runSubscriptionLifecycle } from '../src/jobs/subscription-lifecycle.js';
import { prisma } from '../src/lib/prisma.js';
import { realtime } from '../src/realtime/realtime.js';
import { api, createTenant, createUser, login } from './helpers.js';
import { operatorSession, PLATFORM } from './platform-helpers.js';

const DAY = 86_400_000;
const tag = () => randomBytes(3).toString('hex');
/** A currency code no other test uses, so revenue sums are this test's own. */
const testCurrency = () =>
  `Q${String.fromCharCode(65 + Math.floor(Math.random() * 26))}${String.fromCharCode(65 + Math.floor(Math.random() * 26))}`;

/** A test currency that no subscription payment uses yet: the test database keeps earlier runs. */
async function unusedCurrency(exclude: string[] = []): Promise<string> {
  for (;;) {
    const cur = testCurrency();
    if (exclude.includes(cur)) continue;
    if ((await prisma.subscriptionPayment.count({ where: { currency: cur } })) === 0) return cur;
  }
}

async function newPlan(currency = 'USD', price = '20.00') {
  return prisma.subscriptionPlan.create({
    data: {
      code: `plan-${tag()}`,
      name: `Plan ${tag()}`,
      currency,
      monthlyPrice: new Prisma.Decimal(price),
      maxBranches: 2,
      maxUsers: 5,
      features: {},
    },
  });
}

const iso = (ms: number) => new Date(ms).toISOString();

describe('plans', () => {
  it('creates and edits plans; a used plan can be deactivated but not deleted', async () => {
    const { operator, session } = await operatorSession('SUPER_ADMIN');
    const code = `pro-${tag()}`;
    const body = {
      code,
      name: 'Pro Test',
      description: 'For tests',
      monthlyPrice: '99.50',
      currency: 'usd',
      maxUsers: 20,
      maxBranches: 3,
      features: {
        customerPortal: true,
        advancedReports: false,
        smsMessages: false,
        whatsappMessages: false,
        mobileMoneyPayments: false,
      },
      isPublic: true,
      isActive: true,
      sortOrder: 9,
    };
    const created = await session.auth(api().post(`${PLATFORM}/plans`).send(body));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ code, currency: 'USD', monthlyPrice: '99.50' });
    const dup = await session.auth(api().post(`${PLATFORM}/plans`).send(body));
    expect(dup.status).toBe(409);
    const badFeatures = await session.auth(
      api()
        .post(`${PLATFORM}/plans`)
        .send({ ...body, code: `x-${tag()}`, features: { teleport: true } }),
    );
    expect(badFeatures.status).toBe(422);

    const edited = await session.auth(
      api()
        .patch(`${PLATFORM}/plans/${created.body.id}`)
        .send({ monthlyPrice: '120.00', code: 'changed' }),
    );
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ code, monthlyPrice: '120.00' });

    // Used by a workspace: delete refused, deactivate allowed.
    const t = await createTenant('plan-used');
    await prisma.subscription.updateMany({
      where: { tenantId: t.tenant.id },
      data: { planId: created.body.id },
    });
    const del = await session.auth(api().delete(`${PLATFORM}/plans/${created.body.id}`));
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('PLAN_IN_USE');
    const off = await session.auth(
      api().patch(`${PLATFORM}/plans/${created.body.id}`).send({ isActive: false }),
    );
    expect(off.body).toMatchObject({ isActive: false, activeSubscriptions: 1 });

    const unused = await newPlan();
    const gone = await session.auth(api().delete(`${PLATFORM}/plans/${unused.id}`));
    expect(gone.status).toBe(204);

    const list = await session.auth(api().get(`${PLATFORM}/plans`));
    expect(list.body.data.some((p: { code: string }) => p.code === code)).toBe(true);
    const audit = await prisma.auditLog.findMany({
      where: { actorPlatformUserId: operator.id, tenantId: null },
      select: { action: true },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'platform.plan.created',
        'platform.plan.updated',
        'platform.plan.deleted',
      ]),
    );
  });
});

describe('subscription payments', () => {
  it('records a payment: the subscription and the workspace become active for that period', async () => {
    const { operator, session } = await operatorSession('BILLING');
    const t = await createTenant('pay', 'starter');
    const cur = testCurrency();
    const sub0 = await session.auth(api().get(`${PLATFORM}/subscriptions/${t.tenant.id}`));
    expect(sub0.body.subscription).toMatchObject({ status: 'TRIALING', version: 1 });

    const now = Date.now();
    const pay = {
      amount: '49.00',
      currency: cur,
      method: 'BANK_TRANSFER',
      reference: 'TRX-1',
      paidAt: iso(now),
      periodStart: iso(now),
      periodEnd: iso(now + 30 * DAY),
      version: 1,
    };
    const res = await session.auth(
      api().post(`${PLATFORM}/subscriptions/${t.tenant.id}/payments`).send(pay),
    );
    expect(res.status).toBe(201);
    expect(res.body.subscription).toMatchObject({
      status: 'ACTIVE',
      access: 'active',
      currentPeriodEnd: pay.periodEnd,
      version: 2,
    });
    expect(res.body.payments[0]).toMatchObject({
      amount: '49.00',
      currency: cur,
      recordedBy: { id: operator.id },
      voidedAt: null,
    });
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: t.tenant.id } });
    expect(tenant.status).toBe('ACTIVE');

    // A stale version is refused.
    const stale = await session.auth(
      api().post(`${PLATFORM}/subscriptions/${t.tenant.id}/payments`).send(pay),
    );
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('SUBSCRIPTION_VERSION_CONFLICT');

    const invalid = await session.auth(
      api()
        .post(`${PLATFORM}/subscriptions/${t.tenant.id}/payments`)
        .send({ ...pay, version: 2, amount: '-1', periodEnd: iso(now - DAY) }),
    );
    expect(invalid.status).toBe(422);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { tenantId: t.tenant.id, action: 'platform.subscription.payment_recorded' },
    });
    expect(audit).toMatchObject({ actorType: 'PLATFORM_USER', actorPlatformUserId: operator.id });
  });

  it('voids a payment with a reason and recomputes the period from the remaining payments', async () => {
    const { session } = await operatorSession('BILLING');
    const t = await createTenant('void', 'starter');
    const cur = testCurrency();
    const now = Date.now();
    const url = `${PLATFORM}/subscriptions/${t.tenant.id}`;
    const pay = (from: number, to: number, version: number) =>
      session.auth(
        api()
          .post(`${url}/payments`)
          .send({
            amount: '10.00',
            currency: cur,
            method: 'MOBILE_MONEY',
            paidAt: iso(now),
            periodStart: iso(from),
            periodEnd: iso(to),
            version,
          }),
      );
    const first = await pay(now - 10 * DAY, now + 20 * DAY, 1);
    const second = await pay(now + 20 * DAY, now + 50 * DAY, first.body.subscription.version);
    expect(second.body.subscription.currentPeriodEnd).toBe(iso(now + 50 * DAY));
    expect(second.body.subscription.currentPeriodStart).toBe(iso(now + 20 * DAY));
    const secondId = second.body.payments.find(
      (p: { periodEnd: string }) => p.periodEnd === iso(now + 50 * DAY),
    ).id;

    const noReason = await session.auth(
      api()
        .post(`${url}/payments/${secondId}/void`)
        .send({ version: second.body.subscription.version }),
    );
    expect(noReason.status).toBe(422);
    const voided = await session.auth(
      api()
        .post(`${url}/payments/${secondId}/void`)
        .send({ reason: 'Bank reversed it', version: second.body.subscription.version }),
    );
    expect(voided.status).toBe(200);
    expect(voided.body.subscription).toMatchObject({
      status: 'ACTIVE',
      currentPeriodEnd: iso(now + 20 * DAY),
    });
    const v = voided.body.payments.find((p: { id: string }) => p.id === secondId);
    expect(v).toMatchObject({ voidReason: 'Bank reversed it' });
    expect(v.voidedAt).not.toBeNull();
    expect(v.voidedBy).not.toBeNull();
    // The row still exists with its amount (never edited or deleted).
    const row = await prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: secondId } });
    expect(row.amount.toFixed(2)).toBe('10.00');

    const again = await session.auth(
      api()
        .post(`${url}/payments/${secondId}/void`)
        .send({ reason: 'Twice', version: voided.body.subscription.version }),
    );
    expect(again.status).toBe(409);

    // Voiding the last payment: the trial is over (pay ended it), so the subscription expires.
    await prisma.subscription.updateMany({
      where: { tenantId: t.tenant.id },
      data: { trialEndsAt: new Date(now - DAY) },
    });
    const firstId = voided.body.payments.find((p: { voidedAt: string | null }) => !p.voidedAt).id;
    const last = await session.auth(
      api()
        .post(`${url}/payments/${firstId}/void`)
        .send({ reason: 'Duplicate entry', version: voided.body.subscription.version }),
    );
    expect(last.body.subscription).toMatchObject({ status: 'EXPIRED', access: 'inactive' });

    // Another workspace's payment is not found through this workspace.
    const other = await createTenant('void-other');
    const cross = await session.auth(
      api()
        .post(`${PLATFORM}/subscriptions/${other.tenant.id}/payments/${firstId}/void`)
        .send({ reason: 'Cross tenant', version: 1 }),
    );
    expect(cross.status).toBe(404);
    const audit = await prisma.auditLog.count({
      where: { tenantId: t.tenant.id, action: 'platform.subscription.payment_voided' },
    });
    expect(audit).toBe(2);
  });

  it('a payment whose period already ended leaves the subscription past due', async () => {
    const { session } = await operatorSession('BILLING');
    const t = await createTenant('late', 'starter');
    const now = Date.now();
    const res = await session.auth(
      api()
        .post(`${PLATFORM}/subscriptions/${t.tenant.id}/payments`)
        .send({
          amount: '5.00',
          currency: testCurrency(),
          method: 'CASH',
          paidAt: iso(now - 40 * DAY),
          periodStart: iso(now - 32 * DAY),
          periodEnd: iso(now - 2 * DAY),
          version: 1,
        }),
    );
    expect(res.body.subscription).toMatchObject({ status: 'PAST_DUE', access: 'grace' });
    expect(res.body.subscription.pastDueAt).toBe(iso(now - 2 * DAY));
  });

  it('changes plan, extends a trial and cancels, with optimistic concurrency', async () => {
    const { session } = await operatorSession('SUPER_ADMIN');
    const t = await createTenant('subchg', 'starter');
    const plan = await newPlan();
    const url = `${PLATFORM}/subscriptions/${t.tenant.id}`;

    const changed = await session.auth(
      api().post(`${url}/plan`).send({ planCode: plan.code, version: 1 }),
    );
    expect(changed.status).toBe(200);
    expect(changed.body.subscription.plan.code).toBe(plan.code);
    const conflict = await session.auth(
      api().post(`${url}/plan`).send({ planCode: 'professional', version: 1 }),
    );
    expect(conflict.status).toBe(409);

    // An expired trial without payments can be extended.
    await prisma.subscription.updateMany({
      where: { tenantId: t.tenant.id },
      data: { status: 'EXPIRED', trialEndsAt: new Date(Date.now() - DAY) },
    });
    const extended = await session.auth(
      api()
        .post(`${url}/extend-trial`)
        .send({ days: 10, version: changed.body.subscription.version }),
    );
    expect(extended.status).toBe(200);
    expect(extended.body.subscription).toMatchObject({ status: 'TRIALING', access: 'trial' });
    const ends = Date.parse(extended.body.subscription.trialEndsAt);
    expect(ends - Date.now()).toBeGreaterThan(9.9 * DAY);

    const noReason = await session.auth(
      api().post(`${url}/cancel`).send({ version: extended.body.subscription.version }),
    );
    expect(noReason.status).toBe(422);
    const cancelled = await session.auth(
      api()
        .post(`${url}/cancel`)
        .send({ reason: 'Customer asked', version: extended.body.subscription.version }),
    );
    expect(cancelled.body.subscription).toMatchObject({ status: 'CANCELLED', access: 'inactive' });
    const notTrial = await session.auth(
      api()
        .post(`${url}/extend-trial`)
        .send({ days: 5, version: cancelled.body.subscription.version }),
    );
    expect(notTrial.status).toBe(409);

    // Paying after a cancellation starts a new subscription; the old one is history.
    const now = Date.now();
    const renewed = await session.auth(
      api()
        .post(`${url}/payments`)
        .send({
          amount: '20.00',
          currency: 'USD',
          method: 'CARD',
          paidAt: iso(now),
          periodStart: iso(now),
          periodEnd: iso(now + 30 * DAY),
          version: cancelled.body.subscription.version,
        }),
    );
    expect(renewed.body.subscription).toMatchObject({
      status: 'ACTIVE',
      plan: { code: plan.code },
    });
    expect(renewed.body.history[0]).toMatchObject({ status: 'CANCELLED' });
    const workspace = await login(t.slug, t.email);
    const me = await workspace.auth(api().get('/api/v1/auth/me'));
    expect(me.status).toBe(200);
  });
});

describe('revenue', () => {
  it('sums non-voided payments per month, plan and currency without converting', async () => {
    const { operator, session } = await operatorSession('BILLING');
    const curA = await unusedCurrency();
    const curB = await unusedCurrency([curA]);
    const plan = await newPlan(curA, '33.00');
    const t1 = await createTenant('rev1');
    const t2 = await createTenant('rev2');
    for (const t of [t1, t2]) {
      await prisma.subscription.updateMany({
        where: { tenantId: t.tenant.id },
        data: { planId: plan.id },
      });
    }
    const month = new Date().toISOString().slice(0, 7);
    const now = Date.now();
    const record = async (tenantId: string, amount: string, currency: string) => {
      const s = await session.auth(api().get(`${PLATFORM}/subscriptions/${tenantId}`));
      return session.auth(
        api()
          .post(`${PLATFORM}/subscriptions/${tenantId}/payments`)
          .send({
            amount,
            currency,
            method: 'BANK_TRANSFER',
            paidAt: iso(now),
            periodStart: iso(now),
            periodEnd: iso(now + 30 * DAY),
            version: s.body.subscription.version,
          }),
      );
    };
    await record(t1.tenant.id, '100.10', curA);
    await record(t2.tenant.id, '0.20', curA);
    const third = await record(t2.tenant.id, '7.00', curB);
    const voidMe = await record(t1.tenant.id, '999.00', curA);
    const voidId = voidMe.body.payments.find((p: { amount: string }) => p.amount === '999.00').id;
    await session.auth(
      api()
        .post(`${PLATFORM}/subscriptions/${t1.tenant.id}/payments/${voidId}/void`)
        .send({ reason: 'Typo in amount', version: voidMe.body.subscription.version }),
    );
    expect(third.status).toBe(201);

    const res = await session.auth(
      api().get(`${PLATFORM}/revenue`).query({ from: month, to: month }),
    );
    expect(res.status).toBe(200);
    const totalA = res.body.totals.find((x: { currency: string }) => x.currency === curA);
    const totalB = res.body.totals.find((x: { currency: string }) => x.currency === curB);
    expect(totalA).toEqual({ currency: curA, total: '100.30', count: 2 });
    expect(totalB).toEqual({ currency: curB, total: '7.00', count: 1 });
    expect(res.body.byMonth).toEqual(
      expect.arrayContaining([{ month, currency: curA, total: '100.30', count: 2 }]),
    );
    expect(res.body.byPlan.filter((p: { plan: { id: string } }) => p.plan.id === plan.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ currency: curA, total: '100.30', count: 2 }),
        expect.objectContaining({ currency: curB, total: '7.00', count: 1 }),
      ]),
    );
    // Contracted MRR comes from plan prices of active subscriptions, per plan currency.
    const mrr = res.body.contractedMrr.find((m: { currency: string }) => m.currency === curA);
    expect(mrr).toEqual({ currency: curA, amount: '66.00', subscriptions: 2 });

    const csv = await session.auth(
      api().get(`${PLATFORM}/revenue/export`).query({ from: month, to: month }),
    );
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(curA);
    expect(csv.text).not.toContain('999.00');
    const monthly = await session.auth(
      api().get(`${PLATFORM}/revenue/export`).query({ from: month, to: month, kind: 'monthly' }),
    );
    expect(monthly.text).toContain(`"${month}","${curA}","100.30","2"`);
    // Bulk exports are privileged reads: each one is in the platform audit log.
    const exports = await prisma.auditLog.findMany({
      where: { actorPlatformUserId: operator.id, action: 'platform.revenue.exported' },
    });
    expect(exports.map((e) => (e.changes as { kind: string }).kind).sort()).toEqual([
      'monthly',
      'payments',
    ]);

    const bad = await session.auth(api().get(`${PLATFORM}/revenue`).query({ from: '2026-13' }));
    expect(bad.status).toBe(422);
  });
});

describe('subscription lifecycle job', () => {
  it('moves subscriptions to past due and expired and notifies owners once', async () => {
    const now = new Date();
    const active = await createTenant('lc-active');
    const grace = await createTenant('lc-grace');
    const trial = await createTenant('lc-trial');
    const soon = await createTenant('lc-soon');
    const editor = await createUser(soon.tenant.id, 'branch_manager');
    await prisma.subscription.updateMany({
      where: { tenantId: active.tenant.id },
      data: { status: 'ACTIVE', currentPeriodEnd: new Date(now.getTime() - DAY) },
    });
    await prisma.subscription.updateMany({
      where: { tenantId: grace.tenant.id },
      data: {
        status: 'PAST_DUE',
        currentPeriodEnd: new Date(now.getTime() - (SUBSCRIPTION_GRACE_DAYS + 1) * DAY),
      },
    });
    await prisma.subscription.updateMany({
      where: { tenantId: trial.tenant.id },
      data: { trialEndsAt: new Date(now.getTime() - 1000) },
    });
    await prisma.subscription.updateMany({
      where: { tenantId: soon.tenant.id },
      data: { trialEndsAt: new Date(now.getTime() + 2 * DAY) },
    });
    const ids = [active, grace, trial, soon].map((t) => t.tenant.id);

    const s1 = await runSubscriptionLifecycle(now, { tenantIds: ids });
    expect(s1).toMatchObject({ pastDue: 1, expired: 2, notified: 4 });
    const subs = await prisma.subscription.findMany({ where: { tenantId: { in: ids } } });
    const status = (id: string) => subs.find((s) => s.tenantId === id)!;
    expect(status(active.tenant.id)).toMatchObject({ status: 'PAST_DUE' });
    expect(status(active.tenant.id).pastDueAt?.getTime()).toBe(now.getTime() - DAY);
    expect(status(grace.tenant.id).status).toBe('EXPIRED');
    expect(status(trial.tenant.id).status).toBe('EXPIRED');
    expect(status(soon.tenant.id).status).toBe('TRIALING');
    // The stored status agrees with the access rule.
    expect(subscriptionAccess(status(active.tenant.id), now)).toBe('grace');
    expect(subscriptionAccess(status(grace.tenant.id), now)).toBe('inactive');

    const notes = await prisma.notification.findMany({
      where: { tenantId: { in: ids }, type: { startsWith: 'subscription.' } },
      select: { tenantId: true, type: true, userId: true, link: true },
    });
    expect(notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tenantId: active.tenant.id, type: 'subscription.past_due' }),
        expect.objectContaining({ tenantId: grace.tenant.id, type: 'subscription.expired' }),
        expect.objectContaining({ tenantId: trial.tenant.id, type: 'subscription.expired' }),
        expect.objectContaining({ tenantId: soon.tenant.id, type: 'subscription.trial_ending' }),
      ]),
    );
    // Owners and settings editors only: the branch manager does not hold settings.edit.
    expect(notes.some((n) => n.userId === editor.id)).toBe(false);

    const s2 = await runSubscriptionLifecycle(now, { tenantIds: ids });
    expect(s2).toMatchObject({ pastDue: 0, expired: 0, notified: 0 });
    const audit = await prisma.auditLog.findMany({
      where: {
        tenantId: { in: ids },
        actorType: 'SYSTEM',
        action: { startsWith: 'subscription.' },
      },
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'subscription.expired',
      'subscription.expired',
      'subscription.past_due',
    ]);
  });
});

describe('workspace refresh', () => {
  it('tells the workspace to reload after a payment, a limit or a feature change', async () => {
    const { session } = await operatorSession('SUPER_ADMIN');
    const t = await createTenant('rt');
    const spy = vi.spyOn(realtime, 'toTenant');
    try {
      const now = Date.now();
      await session.auth(
        api()
          .post(`${PLATFORM}/subscriptions/${t.tenant.id}/payments`)
          .send({
            amount: '1.00',
            currency: 'USD',
            method: 'CASH',
            paidAt: iso(now),
            periodStart: iso(now),
            periodEnd: iso(now + 30 * DAY),
            version: 1,
          }),
      );
      await session.auth(
        api()
          .put(`${PLATFORM}/tenants/${t.tenant.id}/limits`)
          .send({ maxUsersOverride: 9, maxBranchesOverride: null, reason: 'Agreed limit' }),
      );
      await session.auth(
        api()
          .put(`${PLATFORM}/tenants/${t.tenant.id}/features/smsMessages`)
          .send({ enabled: false, reason: 'Not yet' }),
      );
      const calls = spy.mock.calls.filter(
        ([id, ev]) => id === t.tenant.id && ev === 'tenant:changed',
      );
      expect(calls).toHaveLength(3);
    } finally {
      spy.mockRestore();
    }
  });
});
