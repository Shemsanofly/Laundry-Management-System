/**
 * Platform console, workspaces: list and filters, audited detail and audit-log reads, onboarding
 * (the operator never sees the owner's password), status changes, limits and feature overrides,
 * usage analytics.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setEmailSender, type EmailSender } from '../src/integrations/email/email.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, login, PASSWORD } from './helpers.js';
import { operatorSession, PLATFORM } from './platform-helpers.js';
import { outbox } from './setup.js';

const tag = () => randomBytes(3).toString('hex');

describe('workspace list and detail', () => {
  it('lists workspaces with search, filters and counts', async () => {
    const { session } = await operatorSession('SUPPORT');
    const a = await createTenant('list', 'starter');
    await prisma.tenant.update({ where: { id: a.tenant.id }, data: { name: `Zeta ${a.slug}` } });

    const bySlug = await session.auth(
      api().get(`${PLATFORM}/tenants`).query({ search: a.slug.toUpperCase() }),
    );
    expect(bySlug.status).toBe(200);
    expect(bySlug.body.data).toHaveLength(1);
    expect(bySlug.body.data[0]).toMatchObject({
      id: a.tenant.id,
      slug: a.slug,
      status: 'TRIAL',
      plan: { code: 'starter' },
      subscription: { status: 'TRIALING', access: 'trial' },
      users: 1,
      branches: 1,
      lastActivityAt: null,
    });

    // Filters combine with the search.
    for (const [query, expected] of [
      [{ access: 'trial' }, 1],
      [{ access: 'inactive' }, 0],
      [{ status: 'TRIAL' }, 1],
      [{ status: 'SUSPENDED' }, 0],
    ] as const) {
      const res = await session.auth(
        api()
          .get(`${PLATFORM}/tenants`)
          .query({ search: a.slug, ...query }),
      );
      expect(res.body.data, JSON.stringify(query)).toHaveLength(expected);
    }

    // An expired trial is "inactive"; a sign-in shows as last activity.
    await prisma.subscription.updateMany({
      where: { tenantId: a.tenant.id },
      data: { trialEndsAt: new Date(Date.now() - 1000) },
    });
    await login(a.slug, a.email);
    const inactive = await session.auth(
      api().get(`${PLATFORM}/tenants`).query({ search: a.slug, access: 'inactive' }),
    );
    expect(inactive.body.data).toHaveLength(1);
    expect(inactive.body.data[0].subscription.access).toBe('inactive');
    expect(inactive.body.data[0].lastActivityAt).not.toBeNull();

    // Wildcards in the search are taken literally.
    const wild = await session.auth(api().get(`${PLATFORM}/tenants`).query({ search: '%_%' }));
    expect(wild.status).toBe(200);
    expect(wild.body.data.every((t: { name: string }) => t.name.includes('%_%'))).toBe(true);
  });

  it('audits every read of a workspace and of its audit log', async () => {
    const { operator, session } = await operatorSession('BILLING');
    const t = await createTenant('detail');

    const detail = await session.auth(api().get(`${PLATFORM}/tenants/${t.tenant.id}`));
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      id: t.tenant.id,
      owner: { email: t.email },
      subscription: { status: 'TRIALING', plan: { code: 'professional' } },
      usage: { users: 1, branches: 1, customers: 0, ordersLast30Days: 0, storageBytes: 0 },
      limits: { maxUsersOverride: null, effective: { maxUsers: 50, maxBranches: 5 } },
    });
    expect(detail.body.features.customerPortal).toBe(true);
    expect(detail.body.recentAudit[0].action).toBe('tenant.created');

    const auditLog = await session.auth(api().get(`${PLATFORM}/tenants/${t.tenant.id}/audit`));
    expect(auditLog.status).toBe(200);
    expect(auditLog.body.data.map((a: { action: string }) => a.action)).toContain(
      'platform.tenant.viewed',
    );

    const trail = await prisma.auditLog.findMany({
      where: { tenantId: t.tenant.id, actorPlatformUserId: operator.id },
      orderBy: { id: 'asc' },
    });
    expect(trail.map((a) => [a.action, a.actorType])).toEqual([
      ['platform.tenant.viewed', 'PLATFORM_USER'],
      ['platform.tenant.audit_viewed', 'PLATFORM_USER'],
    ]);

    const missing = await session.auth(api().get(`${PLATFORM}/tenants/nope-${tag()}`));
    expect(missing.status).toBe(404);
    const missingAudit = await session.auth(api().get(`${PLATFORM}/tenants/nope-${tag()}/audit`));
    expect(missingAudit.status).toBe(404);
  });
});

describe('onboarding', () => {
  it('creates a workspace whose owner sets their own password through an emailed link', async () => {
    const { operator, session } = await operatorSession('SUPPORT');
    const slug = `onb-${tag()}`;
    const email = `owner@${slug}.test`;
    const before = outbox.length;
    const res = await session.auth(
      api()
        .post(`${PLATFORM}/tenants`)
        .send({
          name: 'Onboarded Laundry',
          slug,
          planCode: 'starter',
          start: 'TRIAL',
          trialDays: 21,
          owner: { name: 'New Owner', email, phone: '+255 712 000 111' },
        }),
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tenant: { slug },
      owner: { email },
      emailed: true,
      passwordSetUrl: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password"\s*:/i);
    const mail = outbox.slice(before).find((m) => m.to === email);
    expect(mail?.text).toContain(slug);
    const token = /token=([^\s]+)/.exec(mail!.text)![1]!;

    const sub = await prisma.subscription.findFirstOrThrow({
      where: { tenantId: res.body.tenant.id },
    });
    expect(sub.status).toBe('TRIALING');
    expect(sub.trialEndsAt!.getTime() - Date.now()).toBeGreaterThan(20 * 86_400_000);

    // Nobody knows the initial password; the link sets it.
    const blocked = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: slug, email, password: PASSWORD });
    expect(blocked.status).toBe(401);
    const reset = await api()
      .post('/api/v1/auth/password/reset')
      .send({ token: decodeURIComponent(token), password: PASSWORD });
    expect(reset.status).toBe(204);
    await login(slug, email);

    const audit = await prisma.auditLog.findMany({
      where: { tenantId: res.body.tenant.id, actorPlatformUserId: operator.id },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['tenant.created', 'platform.tenant.onboarded']),
    );
    expect(JSON.stringify(audit.map((a) => a.changes))).not.toContain(token);
  });

  it('returns the link once when email is not configured, and can start a paid period', async () => {
    const { session } = await operatorSession('SUPER_ADMIN');
    const disabled: EmailSender = { enabled: false, send: async () => undefined };
    setEmailSender(disabled);
    try {
      const slug = `paid-${tag()}`;
      const res = await session.auth(
        api()
          .post(`${PLATFORM}/tenants`)
          .send({
            name: 'Paid Laundry',
            slug,
            planCode: 'professional',
            start: 'ACTIVE',
            periodMonths: 3,
            owner: { name: 'Paid Owner', email: `owner@${slug}.test` },
          }),
      );
      expect(res.status).toBe(201);
      expect(res.body.emailed).toBe(false);
      expect(res.body.passwordSetUrl).toMatch(/\/reset-password\?token=/);
      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug } });
      expect(tenant.status).toBe('ACTIVE');
      const sub = await prisma.subscription.findFirstOrThrow({ where: { tenantId: tenant.id } });
      expect(sub.status).toBe('ACTIVE');
      expect(sub.trialEndsAt).toBeNull();
      expect(sub.currentPeriodEnd!.getTime() - Date.now()).toBeGreaterThan(85 * 86_400_000);

      // A new link replaces the previous one.
      const again = await session.auth(api().post(`${PLATFORM}/tenants/${tenant.id}/owner-link`));
      expect(again.status).toBe(200);
      expect(again.body.passwordSetUrl).not.toBe(res.body.passwordSetUrl);
      const first = decodeURIComponent(/token=(.+)$/.exec(res.body.passwordSetUrl)![1]!);
      const stale = await api()
        .post('/api/v1/auth/password/reset')
        .send({ token: first, password: PASSWORD });
      expect(stale.status).toBe(400);

      // Once the owner has chosen a password, no operator can issue a link for the account.
      const current = decodeURIComponent(/token=(.+)$/.exec(again.body.passwordSetUrl)![1]!);
      const set = await api()
        .post('/api/v1/auth/password/reset')
        .send({ token: current, password: PASSWORD });
      expect(set.status).toBe(204);
      const takeover = await session.auth(
        api().post(`${PLATFORM}/tenants/${tenant.id}/owner-link`),
      );
      expect(takeover.status).toBe(409);
      expect(takeover.body.error.code).toBe('OWNER_ALREADY_ACTIVE');
      expect(takeover.body.passwordSetUrl).toBeUndefined();

      // Starting a paid period is a billing decision: support operators may only start trials.
      const support = await operatorSession('SUPPORT');
      const paidBySupport = await support.session.auth(
        api()
          .post(`${PLATFORM}/tenants`)
          .send({
            name: 'Free Ride Laundry',
            slug: `paid-${tag()}`,
            planCode: 'professional',
            start: 'ACTIVE',
            periodMonths: 24,
            owner: { name: 'Owner', email: `owner@free-${tag()}.test` },
          }),
      );
      expect(paidBySupport.status).toBe(403);
    } finally {
      setEmailSender({ enabled: true, send: async (m) => void outbox.push(m) });
    }
  });

  it('validates the address, plan and trial', async () => {
    const { session } = await operatorSession('SUPPORT');
    const taken = await createTenant('taken');
    const base = {
      name: 'X Laundry',
      planCode: 'starter',
      start: 'TRIAL',
      trialDays: 14,
      owner: { name: 'Owner', email: `o-${tag()}@x.test` },
    };
    const cases: [Record<string, unknown>, number, string][] = [
      [{ ...base, slug: taken.slug }, 409, 'WORKSPACE_TAKEN'],
      [{ ...base, slug: 'admin' }, 422, 'VALIDATION_ERROR'],
      [{ ...base, slug: 'Bad Slug!' }, 422, 'VALIDATION_ERROR'],
      [{ ...base, slug: `ok-${tag()}`, planCode: 'no-such-plan' }, 422, 'VALIDATION_ERROR'],
      [{ ...base, slug: `ok-${tag()}`, trialDays: undefined }, 422, 'VALIDATION_ERROR'],
      [{ ...base, slug: `ok-${tag()}`, start: 'ACTIVE' }, 422, 'VALIDATION_ERROR'],
    ];
    for (const [body, status, code] of cases) {
      const res = await session.auth(api().post(`${PLATFORM}/tenants`).send(body));
      expect(res.status, JSON.stringify(body)).toBe(status);
      expect(res.body.error.code).toBe(code);
    }
    const reserved = await session.auth(
      api()
        .post(`${PLATFORM}/tenants`)
        .send({ ...base, slug: 'admin' }),
    );
    expect(reserved.body.error.details[0].path).toBe('slug');
  });
});

describe('status, limits and features', () => {
  it('suspends (signing everybody out), reactivates and cancels with a reason', async () => {
    const { operator, session } = await operatorSession('SUPPORT');
    const t = await createTenant('status');
    const owner = await login(t.slug, t.email);
    expect((await owner.auth(api().get('/api/v1/auth/me'))).status).toBe(200);

    const noReason = await session.auth(
      api().post(`${PLATFORM}/tenants/${t.tenant.id}/suspend`).send({}),
    );
    expect(noReason.status).toBe(422);

    const suspended = await session.auth(
      api().post(`${PLATFORM}/tenants/${t.tenant.id}/suspend`).send({ reason: 'Unpaid invoices' }),
    );
    expect(suspended.status).toBe(200);
    expect(suspended.body).toMatchObject({ status: 'SUSPENDED', statusReason: 'Unpaid invoices' });
    expect(suspended.body.statusChangedAt).not.toBeNull();
    const after = await owner.auth(api().get('/api/v1/auth/me'));
    expect(after.status).toBe(401);
    const sessions = await prisma.userSession.count({
      where: { tenantId: t.tenant.id, revokedAt: null },
    });
    expect(sessions).toBe(0);

    const twice = await session.auth(
      api().post(`${PLATFORM}/tenants/${t.tenant.id}/suspend`).send({ reason: 'Again please' }),
    );
    expect(twice.status).toBe(409);

    const back = await session.auth(
      api().post(`${PLATFORM}/tenants/${t.tenant.id}/reactivate`).send({ reason: 'Paid in full' }),
    );
    expect(back.body.status).toBe('TRIAL');
    await login(t.slug, t.email);

    // Cancelling also ends the subscription: support may not, a super-admin may.
    const refused = await session.auth(
      api().post(`${PLATFORM}/tenants/${t.tenant.id}/cancel`).send({ reason: 'Closed business' }),
    );
    expect(refused.status).toBe(403);
    const admin = await operatorSession('SUPER_ADMIN');
    const cancelled = await admin.session.auth(
      api().post(`${PLATFORM}/tenants/${t.tenant.id}/cancel`).send({ reason: 'Closed business' }),
    );
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.subscription.status).toBe('CANCELLED');
    expect(
      await prisma.auditLog.count({
        where: { actorPlatformUserId: admin.operator.id, action: 'platform.tenant.cancelled' },
      }),
    ).toBe(1);

    const actions = await prisma.auditLog.findMany({
      where: { tenantId: t.tenant.id, actorPlatformUserId: operator.id },
      orderBy: { id: 'asc' },
      select: { action: true, changes: true },
    });
    expect(actions.map((a) => a.action)).toEqual([
      'platform.tenant.suspended',
      'platform.tenant.reactivated',
    ]);
    expect(actions[0]!.changes).toMatchObject({
      reason: 'Unpaid invoices',
      status: { from: 'TRIAL', to: 'SUSPENDED' },
    });
  });

  it('overrides limits and features for one workspace, enforced by the workspace API', async () => {
    const { operator, session } = await operatorSession('SUPER_ADMIN');
    const t = await createTenant('limits', 'basic');
    const owner = await login(t.slug, t.email);

    const limits = await session.auth(
      api()
        .put(`${PLATFORM}/tenants/${t.tenant.id}/limits`)
        .send({ maxUsersOverride: 1, maxBranchesOverride: null, reason: 'Agreed small team' }),
    );
    expect(limits.status).toBe(200);
    expect(limits.body.limits).toMatchObject({
      maxUsersOverride: 1,
      effective: { maxUsers: 1, maxBranches: 2 },
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: t.tenant.id, key: 'receptionist' },
    });
    const invite = await owner.auth(
      api()
        .post('/api/v1/users')
        .send({
          name: 'Extra User',
          email: `x-${tag()}@x.test`,
          roleId: role.id,
          password: PASSWORD,
        }),
    );
    expect(invite.status).toBe(402);
    expect(invite.body.error.code).toBe('PLAN_LIMIT_REACHED');

    const on = await session.auth(
      api()
        .put(`${PLATFORM}/tenants/${t.tenant.id}/features/advancedReports`)
        .send({ enabled: true, reason: 'Pilot of reports' }),
    );
    expect(on.status).toBe(200);
    expect(on.body.features.advancedReports).toBe(true);
    expect(on.body.planFeatures.advancedReports).toBe(false);
    expect(on.body.featureOverrides[0]).toMatchObject({
      feature: 'advancedReports',
      enabled: true,
      reason: 'Pilot of reports',
      setBy: { id: operator.id },
    });

    const cleared = await session.auth(
      api()
        .put(`${PLATFORM}/tenants/${t.tenant.id}/features/advancedReports`)
        .send({ enabled: null, reason: 'Pilot finished' }),
    );
    expect(cleared.body.features.advancedReports).toBe(false);
    expect(cleared.body.featureOverrides).toEqual([]);

    const unknown = await session.auth(
      api()
        .put(`${PLATFORM}/tenants/${t.tenant.id}/features/teleport`)
        .send({ enabled: true, reason: 'Nope nope' }),
    );
    expect(unknown.status).toBe(422);

    const actions = await prisma.auditLog.findMany({
      where: { tenantId: t.tenant.id, actorPlatformUserId: operator.id },
      orderBy: { id: 'asc' },
    });
    expect(actions.map((a) => a.action)).toEqual([
      'platform.tenant.limits_changed',
      'platform.tenant.feature_set',
      'platform.tenant.feature_cleared',
    ]);
  });
});

describe('usage analytics', () => {
  it('reports live totals and per-workspace usage', async () => {
    const { session } = await operatorSession('SUPPORT');
    const t = await createTenant('usage');
    const before = await session.auth(api().get(`${PLATFORM}/analytics`));
    expect(before.status).toBe(200);
    expect(before.body.tenants.total).toBeGreaterThan(0);
    expect(before.body.newTenantsByMonth).toHaveLength(12);
    expect(before.body.ordersByMonth).toHaveLength(12);
    const sumAccess = Object.values(before.body.tenants.byAccess as Record<string, number>).reduce(
      (a, b) => a + b,
      0,
    );
    expect(sumAccess).toBe(before.body.tenants.total);

    await createTenant('usage2');
    const after = await session.auth(api().get(`${PLATFORM}/analytics`));
    expect(after.body.tenants.total).toBeGreaterThanOrEqual(before.body.tenants.total + 1);

    const table = await session.auth(
      api().get(`${PLATFORM}/analytics/tenants`).query({ search: t.slug }),
    );
    expect(table.status).toBe(200);
    expect(table.body.data).toEqual([
      expect.objectContaining({
        tenant: expect.objectContaining({ id: t.tenant.id }),
        plan: { code: 'professional', name: 'Professional' },
        users: 1,
        branches: 1,
        customers: 0,
        ordersLast30Days: 0,
        storageBytes: 0,
      }),
    ]);
  });
});
