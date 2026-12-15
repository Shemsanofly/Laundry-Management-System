/**
 * Fixes from the platform console security review: privileged reads of financial and support
 * data are audited (aggregate reads too, once per window), and a plan in use keeps its currency.
 */
import { describe, expect, it } from 'vitest';
import { AGGREGATE_READ_WINDOW_MS } from '../src/modules/platform/common.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, login } from './helpers.js';
import { operatorSession, PLATFORM } from './platform-helpers.js';

describe('platform console review fixes', () => {
  it('audits reads of a subscription and of a support request', async () => {
    const t = await createTenant('review-reads');
    const owner = await login(t.slug, t.email);
    const ticket = await owner.auth(
      api().post('/api/v1/support').send({
        subject: 'Invoice question',
        category: 'BILLING',
        message: 'Why was I charged twice?',
      }),
    );
    expect(ticket.status).toBe(201);

    const { operator, session } = await operatorSession('SUPPORT');
    expect((await session.auth(api().get(`${PLATFORM}/support/${ticket.body.id}`))).status).toBe(
      200,
    );
    const billing = await operatorSession('BILLING');
    expect(
      (await billing.session.auth(api().get(`${PLATFORM}/subscriptions/${t.tenant.id}`))).status,
    ).toBe(200);

    const entries = await prisma.auditLog.findMany({
      where: {
        tenantId: t.tenant.id,
        action: { in: ['platform.support.viewed', 'platform.subscription.viewed'] },
      },
      select: { action: true, actorPlatformUserId: true, entityId: true },
    });
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          action: 'platform.support.viewed',
          actorPlatformUserId: operator.id,
          entityId: ticket.body.id,
        },
        {
          action: 'platform.subscription.viewed',
          actorPlatformUserId: billing.operator.id,
          entityId: t.tenant.id,
        },
      ]),
    );
  });

  it('keeps the currency of a plan that a workspace has used', async () => {
    const { session } = await operatorSession('SUPER_ADMIN');
    const plan = await prisma.subscriptionPlan.findUniqueOrThrow({
      where: { code: 'professional' },
    });
    const res = await session.auth(
      api()
        .patch(`${PLATFORM}/plans/${plan.id}`)
        .send({ currency: plan.currency === 'USD' ? 'TZS' : 'USD' }),
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PLAN_IN_USE');
    const after = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { id: plan.id } });
    expect(after.currency).toBe(plan.currency);
  });
  it('audits reads of revenue and of platform-wide usage, once per window for the same read', async () => {
    const billing = await operatorSession('BILLING');
    const revenue = (query: Record<string, string>) =>
      billing.session.auth(api().get(`${PLATFORM}/revenue`).query(query));
    expect((await revenue({ from: '2026-01', to: '2026-06' })).status).toBe(200);
    expect((await revenue({ from: '2026-01', to: '2026-06' })).status).toBe(200); // a refetch
    expect((await revenue({ from: '2025-01', to: '2025-12' })).status).toBe(200); // another read

    const support = await operatorSession('SUPPORT');
    expect((await support.session.auth(api().get(`${PLATFORM}/analytics`))).status).toBe(200);
    expect(
      (
        await support.session.auth(
          api().get(`${PLATFORM}/analytics/tenants`).query({ search: 'x' }),
        )
      ).status,
    ).toBe(200);

    const entries = await prisma.auditLog.findMany({
      where: {
        actorPlatformUserId: { in: [billing.operator.id, support.operator.id] },
        action: {
          in: ['platform.revenue.viewed', 'platform.analytics.viewed', 'platform.usage.viewed'],
        },
      },
      orderBy: { id: 'asc' },
      select: { action: true, tenantId: true, changes: true },
    });
    expect(entries).toEqual([
      {
        action: 'platform.revenue.viewed',
        tenantId: null,
        changes: { from: '2026-01', to: '2026-06' },
      },
      {
        action: 'platform.revenue.viewed',
        tenantId: null,
        changes: { from: '2025-01', to: '2025-12' },
      },
      { action: 'platform.analytics.viewed', tenantId: null, changes: {} },
      expect.objectContaining({ action: 'platform.usage.viewed', tenantId: null }),
    ]);

    // Once the window has passed, the same read is recorded again.
    await prisma.auditLog.updateMany({
      where: { actorPlatformUserId: billing.operator.id, action: 'platform.revenue.viewed' },
      data: { createdAt: new Date(Date.now() - AGGREGATE_READ_WINDOW_MS - 1000) },
    });
    expect((await revenue({ from: '2026-01', to: '2026-06' })).status).toBe(200);
    expect(
      await prisma.auditLog.count({
        where: { actorPlatformUserId: billing.operator.id, action: 'platform.revenue.viewed' },
      }),
    ).toBe(3);
  });
});
