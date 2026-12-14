/**
 * Plan features, per-workspace overrides, limits and subscription access are enforced by the API,
 * whatever the web app shows.
 */
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, PASSWORD } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';
import { createOperator } from './platform-helpers.js';

const DAY = 24 * 3600 * 1000;

describe('plan features', () => {
  it('reports features and subscription access in the session', async () => {
    const t = await createTenant('ent-me');
    const s = await login(t.slug, t.email);
    const me = expectStatus(await s.auth(api().get('/api/v1/auth/me')), 200);
    expect(me.tenant.features).toMatchObject({ customerPortal: true, advancedReports: true });
    expect(me.tenant.subscription).toMatchObject({ status: 'TRIALING', access: 'trial' });
  });

  it('blocks features outside the plan until an operator grants them', async () => {
    const t = await createTenant('ent-basic', 'basic');
    const s = await login(t.slug, t.email);
    const costing = await s.auth(
      api().get('/api/v1/costing/batches?from=2026-01-01&to=2026-01-31'),
    );
    expect(costing.status).toBe(402);
    expect(costing.body.error.code).toBe('FEATURE_NOT_IN_PLAN');

    const customer = expectStatus(
      await s.auth(api().post('/api/v1/customers')).send({ code: 'BAS', name: 'Basic Hotel' }),
      201,
    );
    const portalUser = await s
      .auth(api().post(`/api/v1/customers/${customer.id}/portal-users`))
      .send({ name: 'Front desk', email: 'fd@basic.example.test', password: PASSWORD });
    expect(portalUser.status).toBe(402);
    expect(portalUser.body.error.code).toBe('FEATURE_NOT_IN_PLAN');

    // A portal account that already exists cannot sign in or use a token while the plan lacks it.
    const portal = await createUser(t.tenant.id, 'customer', { customerId: customer.id });
    const denied = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: portal.email, password: PASSWORD });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('PORTAL_NOT_AVAILABLE');

    const op = await createOperator();
    await prisma.tenantFeatureOverride.createMany({
      data: [
        { tenantId: t.tenant.id, feature: 'advancedReports', enabled: true, setById: op.id },
        { tenantId: t.tenant.id, feature: 'customerPortal', enabled: true, setById: op.id },
      ],
    });
    expect(
      (await s.auth(api().get('/api/v1/costing/batches?from=2026-01-01&to=2026-01-31'))).status,
    ).toBe(200);
    const portalSession = await login(t.slug, portal.email);
    expect((await portalSession.auth(api().get('/api/v1/portal/account'))).status).toBe(200);

    // Taking the feature away again stops the existing session at once.
    await prisma.tenantFeatureOverride.update({
      where: { tenantId_feature: { tenantId: t.tenant.id, feature: 'customerPortal' } },
      data: { enabled: false },
    });
    const after = await portalSession.auth(api().get('/api/v1/portal/account'));
    expect(after.status).toBe(403);
    expect(after.body.error.code).toBe('PORTAL_NOT_AVAILABLE');
  });

  it('applies per-workspace limit overrides', async () => {
    const t = await createTenant('ent-lim', 'starter'); // 1 branch
    const s = await login(t.slug, t.email);
    const branch = (code: string) =>
      s.auth(api().post('/api/v1/branches')).send({ code, name: `Branch ${code}` });
    expect((await branch('B2')).status).toBe(402);
    await prisma.tenant.update({ where: { id: t.tenant.id }, data: { maxBranchesOverride: 2 } });
    expect((await branch('B2')).status).toBe(201);
    expect((await branch('B3')).status).toBe(402);
  });
});

describe('subscription access', () => {
  async function setSubscription(
    tenantId: string,
    data: {
      status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'EXPIRED';
      trialEndsAt?: Date | null;
      currentPeriodEnd?: Date | null;
    },
  ) {
    await prisma.subscription.updateMany({ where: { tenantId }, data });
  }

  it('makes the workspace read-only once the trial is over', async () => {
    const t = await createTenant('ent-trial');
    const s = await login(t.slug, t.email);
    await setSubscription(t.tenant.id, {
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() - DAY),
    });

    expect((await s.auth(api().get('/api/v1/customers'))).status).toBe(200);
    const write = await s
      .auth(api().post('/api/v1/customers'))
      .send({ code: 'RO1', name: 'Read Only Hotel' });
    expect(write.status).toBe(402);
    expect(write.body.error.code).toBe('SUBSCRIPTION_INACTIVE');
    // People can still manage their own account and read notifications.
    expect(
      (await s.auth(api().patch('/api/v1/auth/me')).send({ name: 'Owner Renamed' })).status,
    ).toBe(200);
    expect((await s.auth(api().post('/api/v1/notifications/read-all'))).status).toBe(200);
    const me = expectStatus(await s.auth(api().get('/api/v1/auth/me')), 200);
    expect(me.tenant.subscription.access).toBe('inactive');
  });

  it('gives paid workspaces a grace period after the paid period ends', async () => {
    const t = await createTenant('ent-grace');
    const s = await login(t.slug, t.email);
    const create = (code: string) =>
      s.auth(api().post('/api/v1/customers')).send({ code, name: `Hotel ${code}` });

    await setSubscription(t.tenant.id, {
      status: 'PAST_DUE',
      currentPeriodEnd: new Date(Date.now() - 3 * DAY),
    });
    expect((await create('GR1')).status).toBe(201);

    await setSubscription(t.tenant.id, {
      status: 'PAST_DUE',
      currentPeriodEnd: new Date(Date.now() - 10 * DAY),
    });
    expect((await create('GR2')).status).toBe(402);

    await setSubscription(t.tenant.id, {
      status: 'ACTIVE',
      currentPeriodEnd: new Date(Date.now() + 20 * DAY),
    });
    expect((await create('GR3')).status).toBe(201);

    await setSubscription(t.tenant.id, { status: 'EXPIRED' });
    expect((await create('GR4')).status).toBe(402);
  });
});
