/**
 * The workspace Billing view (GET /api/v1/tenant/billing): permission and audience checks, tenant
 * isolation of the payment history, availability while read-only and voided payments.
 */
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, loginAs } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';
import { createOperator, operatorSession, PLATFORM } from './platform-helpers.js';

const DAY = 24 * 3600 * 1000;

async function recordPayment(
  tenantId: string,
  recordedById: string,
  data: { amount: string; reference: string; paidAt: Date; notes?: string; voidReason?: string },
) {
  const sub = await prisma.subscription.findFirstOrThrow({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
  });
  return prisma.subscriptionPayment.create({
    data: {
      tenantId,
      subscriptionId: sub.id,
      planId: sub.planId,
      amount: new Prisma.Decimal(data.amount),
      currency: 'USD',
      method: 'BANK_TRANSFER',
      reference: data.reference,
      paidAt: data.paidAt,
      periodStart: data.paidAt,
      periodEnd: new Date(data.paidAt.getTime() + 30 * DAY),
      notes: data.notes ?? null,
      recordedById,
      ...(data.voidReason
        ? { voidedAt: new Date(), voidedById: recordedById, voidReason: data.voidReason }
        : {}),
    },
  });
}

describe('workspace billing', () => {
  it('shows the subscription, usage, features, payments and plans', async () => {
    const t = await createTenant('bill-own', 'starter');
    const op = await createOperator('BILLING');
    await recordPayment(t.tenant.id, op.id, {
      amount: '49.00',
      reference: 'BANK-001',
      paidAt: new Date(Date.now() - 40 * DAY),
      notes: 'internal: customer called about discount',
    });
    await recordPayment(t.tenant.id, op.id, {
      amount: '490.00',
      reference: 'BANK-TYPO',
      paidAt: new Date(Date.now() - 5 * DAY),
      voidReason: 'Amount typed wrongly',
    });

    const s = await login(t.slug, t.email);
    const body = expectStatus(await s.auth(api().get('/api/v1/tenant/billing')), 200);

    expect(body.subscription).toMatchObject({
      status: 'TRIALING',
      planCode: 'starter',
      currency: expect.any(String),
    });
    expect(body.access).toBe('trial');
    expect(body.limits).toEqual({ maxUsers: 3, maxBranches: 1 });
    expect(body.usage).toEqual({ users: 1, branches: 1 });
    expect(body.features).toMatchObject({ customerPortal: true, advancedReports: false });

    expect(body.payments).toHaveLength(2);
    const [voided, paid] = body.payments;
    expect(voided).toMatchObject({
      reference: 'BANK-TYPO',
      amount: '490',
      voided: true,
      voidReason: 'Amount typed wrongly',
    });
    expect(voided.voidedAt).toEqual(expect.any(String));
    expect(paid).toMatchObject({ reference: 'BANK-001', voided: false, voidReason: null });
    // Operator identities and internal notes never reach the workspace.
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(op.id);
    expect(raw).not.toContain(op.email);
    expect(raw).not.toContain('internal: customer called');
    for (const p of body.payments) {
      expect(Object.keys(p)).not.toEqual(
        expect.arrayContaining(['recordedById', 'voidedById', 'notes']),
      );
    }

    expect(body.plans.length).toBeGreaterThan(0);
    const current = body.plans.filter((p: { current: boolean }) => p.current);
    expect(current).toHaveLength(1);
    expect(current[0].code).toBe('starter');
  });

  it('applies per-workspace limit and feature overrides', async () => {
    const t = await createTenant('bill-ovr', 'starter');
    const op = await createOperator();
    await prisma.tenant.update({ where: { id: t.tenant.id }, data: { maxUsersOverride: 8 } });
    await prisma.tenantFeatureOverride.create({
      data: { tenantId: t.tenant.id, feature: 'advancedReports', enabled: true, setById: op.id },
    });
    const s = await login(t.slug, t.email);
    const body = expectStatus(await s.auth(api().get('/api/v1/tenant/billing')), 200);
    expect(body.limits.maxUsers).toBe(8);
    expect(body.features.advancedReports).toBe(true);
    // The plan comparison shows what the plan itself includes, not the override.
    const starter = body.plans.find((p: { code: string }) => p.code === 'starter');
    expect(starter.features.advancedReports).toBe(false);
  });

  it('only lists the workspace’s own payments', async () => {
    const a = await createTenant('bill-a');
    const b = await createTenant('bill-b');
    const op = await createOperator('BILLING');
    await recordPayment(a.tenant.id, op.id, {
      amount: '99.00',
      reference: 'A-ONLY',
      paidAt: new Date(Date.now() - DAY),
    });
    await recordPayment(b.tenant.id, op.id, {
      amount: '99.00',
      reference: 'B-ONLY',
      paidAt: new Date(Date.now() - DAY),
    });
    const sa = await login(a.slug, a.email);
    const sb = await login(b.slug, b.email);
    const bodyA = expectStatus(await sa.auth(api().get('/api/v1/tenant/billing')), 200);
    const bodyB = expectStatus(await sb.auth(api().get('/api/v1/tenant/billing')), 200);
    expect(bodyA.payments.map((p: { reference: string }) => p.reference)).toEqual(['A-ONLY']);
    expect(bodyB.payments.map((p: { reference: string }) => p.reference)).toEqual(['B-ONLY']);
  });

  it('needs settings.view and a staff account', async () => {
    const t = await createTenant('bill-perm');
    const driver = await createUser(t.tenant.id, 'driver');
    const portal = await createUser(t.tenant.id, 'customer');
    const manager = await createUser(t.tenant.id, 'branch_manager');

    const asDriver = await loginAs(t.slug, driver);
    expect((await asDriver.auth(api().get('/api/v1/tenant/billing'))).status).toBe(403);
    const asPortal = await loginAs(t.slug, portal);
    expect((await asPortal.auth(api().get('/api/v1/tenant/billing'))).status).toBe(403);
    const asManager = await loginAs(t.slug, manager);
    expect((await asManager.auth(api().get('/api/v1/tenant/billing'))).status).toBe(200);
    expect((await api().get('/api/v1/tenant/billing')).status).toBe(401);
  });

  it('cannot be reached with an operator token, and a workspace token is refused on the platform API', async () => {
    const t = await createTenant('bill-tok');
    const { session: operator } = await operatorSession('BILLING');
    const res = await api()
      .get('/api/v1/tenant/billing')
      .set('Authorization', `Bearer ${operator.token}`);
    expect(res.status).toBe(401);

    const s = await login(t.slug, t.email);
    expect((await s.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);
  });

  it('stays available while the workspace is read-only', async () => {
    const t = await createTenant('bill-ro');
    await prisma.subscription.updateMany({
      where: { tenantId: t.tenant.id },
      data: { status: 'PAST_DUE', currentPeriodEnd: new Date(Date.now() - 10 * DAY) },
    });
    const s = await login(t.slug, t.email);
    const body = expectStatus(await s.auth(api().get('/api/v1/tenant/billing')), 200);
    expect(body.access).toBe('inactive');
    expect(body.subscription.status).toBe('PAST_DUE');
    // Grace ended 7 days after the paid period.
    const expected = new Date(body.subscription.currentPeriodEnd).getTime() + 7 * DAY;
    expect(new Date(body.subscription.graceEndsAt).getTime()).toBe(expected);
  });
});
