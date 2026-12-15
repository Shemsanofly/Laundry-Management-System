/**
 * Platform console, access control and administration: the role matrix of every platform route,
 * separation of operator and workspace tokens, platform flags, system health, the platform audit
 * log and operator management (including the last-super-admin rule).
 */
import {
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformPermission,
  type PlatformRole,
} from '@linenflow/shared';
import { describe, expect, it } from 'vitest';
import { runExclusive } from '../src/lib/jobs.js';
import { assertAnotherSuperAdmin } from '../src/modules/platform/operators/operators.routes.js';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, login, PASSWORD } from './helpers.js';
import {
  createOperator,
  operatorSession,
  PLATFORM,
  platformLogin,
  type PlatformSession,
} from './platform-helpers.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const X = 'does-not-exist';

/** Every platform route except sign-in, with the permissions it needs. */
const ROUTES: [Method, string, PlatformPermission[]][] = [
  ['get', '/tenants', ['tenants.view']],
  ['post', '/tenants', ['tenants.manage']],
  ['get', `/tenants/${X}`, ['tenants.view']],
  ['get', `/tenants/${X}/audit`, ['tenants.view', 'audit.view']],
  ['post', `/tenants/${X}/owner-link`, ['tenants.manage']],
  ['post', `/tenants/${X}/suspend`, ['tenants.manage']],
  ['post', `/tenants/${X}/reactivate`, ['tenants.manage']],
  ['post', `/tenants/${X}/cancel`, ['tenants.manage', 'subscriptions.manage']],
  ['put', `/tenants/${X}/limits`, ['tenants.manage']],
  ['put', `/tenants/${X}/features/customerPortal`, ['tenants.manage']],
  ['get', `/subscriptions/${X}`, ['subscriptions.view']],
  ['post', `/subscriptions/${X}/plan`, ['subscriptions.manage']],
  ['post', `/subscriptions/${X}/extend-trial`, ['subscriptions.manage']],
  ['post', `/subscriptions/${X}/payments`, ['subscriptions.manage']],
  ['post', `/subscriptions/${X}/payments/${X}/void`, ['subscriptions.manage']],
  ['post', `/subscriptions/${X}/cancel`, ['subscriptions.manage']],
  ['get', '/plans', ['subscriptions.view']],
  ['post', '/plans', ['plans.manage']],
  ['patch', `/plans/${X}`, ['plans.manage']],
  ['delete', `/plans/${X}`, ['plans.manage']],
  ['get', '/revenue', ['revenue.view']],
  ['get', '/revenue/export', ['revenue.view']],
  ['get', '/analytics', ['tenants.view']],
  ['get', '/analytics/tenants', ['tenants.view']],
  ['get', '/flags', ['health.view']],
  ['put', '/flags/paymentCollection', ['flags.manage']],
  ['get', '/health', ['health.view']],
  ['get', '/audit', ['audit.view']],
  ['get', '/audit/operators', ['audit.view']],
  ['get', '/operators', ['operators.manage']],
  ['post', '/operators', ['operators.manage']],
  ['patch', `/operators/${X}/role`, ['operators.manage']],
  ['post', `/operators/${X}/disable`, ['operators.manage']],
  ['post', `/operators/${X}/enable`, ['operators.manage']],
  ['post', `/operators/${X}/reset-2fa`, ['operators.manage']],
  ['post', `/operators/${X}/unlock`, ['operators.manage']],
  ['get', '/support', ['support.view']],
  ['get', '/support/assignees', ['support.view']],
  ['get', `/support/${X}`, ['support.view']],
  ['post', `/support/${X}/messages`, ['support.reply']],
  ['patch', `/support/${X}`, ['support.reply']],
];

function call(method: Method, path: string) {
  // Bodies are deliberately empty: authorisation runs before validation.
  return api()[method](`${PLATFORM}${path}`).send({});
}

describe('access control', () => {
  it('refuses each role what its permissions lack (403), on every route', async () => {
    const sessions = {} as Record<PlatformRole, PlatformSession>;
    for (const role of ['SUPPORT', 'BILLING', 'SUPER_ADMIN'] as const) {
      sessions[role] = (await operatorSession(role)).session;
    }
    for (const [method, path, needs] of ROUTES) {
      for (const role of ['SUPPORT', 'BILLING', 'SUPER_ADMIN'] as const) {
        const allowed = needs.every((p) => PLATFORM_ROLE_PERMISSIONS[role].includes(p));
        // Never actually flip the shared flag: only check the refusal for that route.
        if (allowed && path.startsWith('/flags/')) continue;
        const res = await sessions[role].auth(call(method, path));
        if (allowed) expect(res.status, `${role} ${method} ${path}`).not.toBe(403);
        else expect(res.status, `${role} ${method} ${path}`).toBe(403);
      }
    }
  });

  it('rejects anonymous calls and workspace tokens on platform routes (401)', async () => {
    const t = await createTenant('xtoken');
    const owner = await login(t.slug, t.email);
    for (const [method, path] of ROUTES) {
      expect((await call(method, path)).status, `${method} ${path}`).toBe(401);
      expect((await owner.auth(call(method, path))).status, `${method} ${path}`).toBe(401);
    }
  });

  it('rejects operator tokens on workspace routes (401)', async () => {
    const { session } = await operatorSession('SUPER_ADMIN');
    for (const path of ['/auth/me', '/support', '/users', '/tenant', '/orders']) {
      const res = await session.auth(api().get(`/api/v1${path}`));
      expect(res.status, path).toBe(401);
    }
  });
});

describe('platform flags', () => {
  it('lists flags with defaults and lets a super admin change one, audited', async () => {
    const { operator, session } = await operatorSession('SUPER_ADMIN');
    const list = await session.auth(api().get(`${PLATFORM}/flags`));
    expect(list.status).toBe(200);
    const flag = list.body.data.find((f: { key: string }) => f.key === 'paymentCollection');
    expect(flag).toMatchObject({ default: true });
    // Every flag is relied on by another test file running against the same database, so the
    // value is set to what it already is: the write, the response and the audit are exercised
    // without changing behaviour for anyone else.
    const original = flag.enabled as boolean;
    const set = await session.auth(
      api().put(`${PLATFORM}/flags/paymentCollection`).send({ enabled: original }),
    );
    expect(set.status).toBe(200);
    const changed = set.body.data.find((f: { key: string }) => f.key === 'paymentCollection');
    expect(changed).toMatchObject({
      enabled: original,
      overridden: true,
      updatedBy: { id: operator.id },
    });
    expect(changed.updatedAt).not.toBeNull();
    const unknown = await session.auth(
      api().put(`${PLATFORM}/flags/selfDestruct`).send({ enabled: true }),
    );
    expect(unknown.status).toBe(422);
    const audit = await prisma.auditLog.findMany({
      where: { actorPlatformUserId: operator.id, action: 'platform.flag.changed' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.tenantId).toBeNull();
    expect(audit[0]!.changes).toMatchObject({ key: 'paymentCollection' });
  });
});

describe('system health', () => {
  it('reports database, migrations, jobs, process and integrations without secrets', async () => {
    const { session } = await operatorSession('SUPPORT');
    await runExclusive('health-test-job', async () => ({ ok: true }));
    const stale = await prisma.jobRun.create({
      data: {
        job: 'health-test-stale',
        status: 'RUNNING',
        startedAt: new Date(Date.now() - 2 * 3600_000),
      },
    });
    try {
      const res = await session.auth(api().get(`${PLATFORM}/health`));
      expect(res.status).toBe(200);
      expect(res.body.database.ok).toBe(true);
      expect(res.body.database.roundTripMs).toBeGreaterThanOrEqual(0);
      expect(res.body.migrations.latest.name).toMatch(/^\d+_/);
      expect(res.body.migrations.failed).toEqual([]);
      const job = res.body.jobs.find((j: { name: string }) => j.name === 'health-test-job');
      expect(job.lastRun).toMatchObject({ status: 'SUCCEEDED', stale: false });
      expect(job.lastRun.durationMs).toBeGreaterThanOrEqual(0);
      const st = res.body.jobs.find((j: { name: string }) => j.name === 'health-test-stale');
      expect(st.lastRun).toMatchObject({ status: 'RUNNING', stale: true });
      expect(res.body.process.nodeVersion).toBe(process.version);
      expect(typeof res.body.integrations.sms).toBe('boolean');
      expect(Array.isArray(res.body.outboundMessagesLast24h)).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(/DATABASE_URL|postgresql:\/\/|SMTP_PASS/);
    } finally {
      await prisma.jobRun.deleteMany({
        where: { job: { in: ['health-test-job', 'health-test-stale'] } },
      });
      void stale;
    }
  });
});

describe('platform audit log', () => {
  it('shows operator actions and platform events, filtered', async () => {
    const { operator, session } = await operatorSession('BILLING');
    const t = await createTenant('paudit');
    await session.auth(api().get(`${PLATFORM}/tenants/${t.tenant.id}`));
    const res = await session.auth(
      api().get(`${PLATFORM}/audit`).query({ operatorId: operator.id }),
    );
    expect(res.status).toBe(200);
    const actions = res.body.data.map((a: { action: string }) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['platform.tenant.viewed', 'platform.auth.login']),
    );
    expect(res.body.data.every((a: { actor: { id: string } }) => a.actor.id === operator.id)).toBe(
      true,
    );
    const viewed = res.body.data.find(
      (a: { action: string }) => a.action === 'platform.tenant.viewed',
    );
    expect(viewed.tenant).toMatchObject({ id: t.tenant.id, slug: t.slug });

    const prefix = await session.auth(
      api().get(`${PLATFORM}/audit`).query({ operatorId: operator.id, action: 'platform.auth.' }),
    );
    expect(
      prefix.body.data.every((a: { action: string }) => a.action.startsWith('platform.auth.')),
    ).toBe(true);
    const future = await session.auth(
      api().get(`${PLATFORM}/audit`).query({ operatorId: operator.id, from: '2999-01-01' }),
    );
    expect(future.body.data).toEqual([]);
    // Workspace users' own actions are not in the platform log.
    const workspace = await session.auth(
      api().get(`${PLATFORM}/audit`).query({ tenantId: t.tenant.id }),
    );
    expect(
      workspace.body.data.every((a: { actorType: string }) => a.actorType === 'PLATFORM_USER'),
    ).toBe(true);
  });
});

describe('operators', () => {
  it('creates operators who enrol at first sign-in, and manages their access', async () => {
    const { operator: admin, session } = await operatorSession('SUPER_ADMIN');
    const email = `new-op-${Date.now()}@platform.test`;
    const weak = await session.auth(
      api().post(`${PLATFORM}/operators`).send({
        name: 'New Op',
        email,
        role: 'SUPPORT',
        password: 'short',
        reason: 'Test: access review',
      }),
    );
    expect(weak.status).toBe(422);
    // Every change to an operator account needs a written reason.
    const noReason = await session.auth(
      api()
        .post(`${PLATFORM}/operators`)
        .send({ name: 'New Op', email, role: 'SUPPORT', password: PASSWORD }),
    );
    expect(noReason.status).toBe(422);
    const created = await session.auth(
      api().post(`${PLATFORM}/operators`).send({
        name: 'New Op',
        email,
        role: 'SUPPORT',
        password: PASSWORD,
        reason: 'New support hire',
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ email, role: 'SUPPORT', twoFactorEnabled: false });
    expect(JSON.stringify(created.body)).not.toMatch(/password/i);
    const dup = await session.auth(
      api().post(`${PLATFORM}/operators`).send({
        name: 'New Op',
        email,
        role: 'SUPPORT',
        password: PASSWORD,
        reason: 'Test: access review',
      }),
    );
    expect(dup.status).toBe(409);
    const first = await api().post(`${PLATFORM}/auth/login`).send({ email, password: PASSWORD });
    expect(first.body.step).toBe('setupRequired');

    const id = created.body.id as string;
    const role = await session.auth(
      api()
        .patch(`${PLATFORM}/operators/${id}/role`)
        .send({ role: 'BILLING', reason: 'Moved to billing' }),
    );
    expect(role.body.role).toBe('BILLING');

    // Disable signs them out; enable lets them back in.
    const target = await createOperator('SUPPORT');
    const targetSession = await platformLogin(target);
    const unexplained = await session.auth(
      api().post(`${PLATFORM}/operators/${target.id}/disable`).send({ reason: ' ' }),
    );
    expect(unexplained.status).toBe(422);
    const disabled = await session.auth(
      api().post(`${PLATFORM}/operators/${target.id}/disable`).send({ reason: 'Left the company' }),
    );
    expect(disabled.body.isActive).toBe(false);
    expect((await targetSession.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);
    await session.auth(
      api()
        .post(`${PLATFORM}/operators/${target.id}/enable`)
        .send({ reason: 'Test: access review' }),
    );
    await platformLogin(target);

    // Reset two-step verification: set up again at the next sign-in.
    await session.auth(
      api().post(`${PLATFORM}/operators/${target.id}/reset-2fa`).send({ reason: 'Lost phone' }),
    );
    const again = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: target.email, password: PASSWORD });
    expect(again.body.step).toBe('setupRequired');

    // Unlock after failed attempts.
    await prisma.platformUser.update({
      where: { id: target.id },
      data: { lockedUntil: new Date(Date.now() + 3600_000) },
    });
    const list = await session.auth(api().get(`${PLATFORM}/operators`));
    expect(list.body.data.find((o: { id: string }) => o.id === target.id).locked).toBe(true);
    const unlocked = await session.auth(
      api()
        .post(`${PLATFORM}/operators/${target.id}/unlock`)
        .send({ reason: 'Test: access review' }),
    );
    expect(unlocked.body.locked).toBe(false);

    const actions = await prisma.auditLog.findMany({
      where: { actorPlatformUserId: admin.id, action: { startsWith: 'platform.operator.' } },
      orderBy: { id: 'asc' },
      select: { action: true, tenantId: true, changes: true },
    });
    expect(actions.map((a) => a.action)).toEqual([
      'platform.operator.created',
      'platform.operator.role_changed',
      'platform.operator.disabled',
      'platform.operator.enabled',
      'platform.operator.2fa_reset',
      'platform.operator.unlocked',
    ]);
    expect(actions.every((a) => a.tenantId === null)).toBe(true);
    expect(actions.map((a) => (a.changes as { reason?: string }).reason)).toEqual([
      'New support hire',
      'Moved to billing',
      'Left the company',
      'Test: access review',
      'Lost phone',
      'Test: access review',
    ]);
  });

  it('never lets operators change themselves or remove the last active super admin', async () => {
    const { operator: me, session } = await operatorSession('SUPER_ADMIN');
    for (const [method, path, body] of [
      ['post', `/operators/${me.id}/disable`, { reason: 'Test: access review' }],
      ['patch', `/operators/${me.id}/role`, { role: 'SUPPORT', reason: 'Test: access review' }],
      ['post', `/operators/${me.id}/reset-2fa`, { reason: 'Test: access review' }],
    ] as const) {
      const res = await session.auth(api()[method](`${PLATFORM}${path}`).send(body));
      expect(res.status, path).toBe(409);
      expect(res.body.error.code).toBe('OPERATOR_SELF_CHANGE');
    }

    // Another super admin may demote or disable a super admin while one remains.
    const peer = await createOperator('SUPER_ADMIN');
    const demote = await session.auth(
      api()
        .patch(`${PLATFORM}/operators/${peer.id}/role`)
        .send({ role: 'SUPPORT', reason: 'Test: access review' }),
    );
    expect(demote.status).toBe(200);
    expect(demote.body.role).toBe('SUPPORT');

    // The guard itself: with `me` as the only active super admin, removing `me` is refused. The
    // other super admins of the shared test database are only deactivated inside a transaction
    // that is rolled back, so no other test is affected.
    const rollback = new Error('rollback');
    let refused: unknown = null;
    await prisma
      .$transaction(async (tx) => {
        await tx.platformUser.updateMany({
          where: { role: 'SUPER_ADMIN', isActive: true, id: { not: me.id } },
          data: { isActive: false },
        });
        await assertAnotherSuperAdmin(tx, peer.id); // not a super admin any more: `me` remains
        try {
          await assertAnotherSuperAdmin(tx, me.id);
        } catch (err) {
          refused = err;
        }
        throw rollback;
      })
      .catch((err) => {
        if (err !== rollback) throw err;
      });
    expect(refused).toMatchObject({ status: 409, code: 'LAST_SUPER_ADMIN' });
    expect(
      await prisma.platformUser.count({ where: { role: 'SUPER_ADMIN', isActive: true } }),
    ).toBeGreaterThan(1);
  });
});
