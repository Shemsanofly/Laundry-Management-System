/**
 * Fixes from the platform console security review: privileged reads of financial and support
 * data are audited, and a plan in use keeps its currency.
 */
import { describe, expect, it } from 'vitest';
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
});
