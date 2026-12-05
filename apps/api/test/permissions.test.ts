/** Permission-bypass and privilege-escalation attempts within a single tenant. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let roleIds: Record<string, string>;

beforeAll(async () => {
  t = await createTenant('perm');
  owner = await login(t.slug, t.email);
  const roles = await prisma.role.findMany({ where: { tenantId: t.tenant.id } });
  roleIds = Object.fromEntries(roles.map((r) => [r.key!, r.id]));
});

async function sessionFor(roleKey: Parameters<typeof createUser>[1], branchIds?: string[]) {
  const user = await createUser(t.tenant.id, roleKey, { branchIds });
  return { user, s: await login(t.slug, user.email) };
}

describe('endpoint permissions', () => {
  it.each([
    ['receptionist', 'get', '/api/v1/users'],
    ['receptionist', 'get', '/api/v1/audit-logs'],
    ['laundry_operator', 'get', '/api/v1/tenant'],
    ['laundry_operator', 'get', '/api/v1/roles'],
    ['driver', 'get', '/api/v1/tenant/overview'],
    ['accountant', 'get', '/api/v1/audit-logs/export'],
    ['qc_officer', 'patch', '/api/v1/tenant/settings'],
  ] as const)('%s cannot %s %s', async (role, method, url) => {
    const { s } = await sessionFor(role);
    const res = await s.auth(api()[method](url)).send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('receptionist cannot create users or roles', async () => {
    const { s } = await sessionFor('receptionist');
    const u = await s
      .auth(api().post('/api/v1/users'))
      .send({ name: 'X', email: 'x@x.test', password: 'Passw0rd-long', roleId: roleIds.owner });
    expect(u.status).toBe(403);
    const r = await s
      .auth(api().post('/api/v1/roles'))
      .send({ name: 'Super', permissions: ['settings.edit'] });
    expect(r.status).toBe(403);
  });

  it('customer-portal accounts cannot reach staff endpoints, even ones without a permission', async () => {
    const { s } = await sessionFor('customer');
    expect((await s.auth(api().get('/api/v1/branches'))).status).toBe(403);
    expect((await s.auth(api().get('/api/v1/search?q=ab'))).status).toBe(403);
    expect((await s.auth(api().get('/api/v1/auth/me'))).status).toBe(200);
  });

  it('permission changes apply to existing tokens immediately', async () => {
    const role = await owner
      .auth(api().post('/api/v1/roles'))
      .send({ name: `Auditor ${Date.now()}`, permissions: ['audit_logs.view'] });
    const user = await createUser(t.tenant.id, { roleId: role.body.id });
    const s = await login(t.slug, user.email);
    expect((await s.auth(api().get('/api/v1/audit-logs'))).status).toBe(200);
    await owner.auth(api().patch(`/api/v1/roles/${role.body.id}`)).send({ permissions: [] });
    expect((await s.auth(api().get('/api/v1/audit-logs'))).status).toBe(403);
  });
});

describe('privilege escalation', () => {
  it('a manager cannot assign the owner role or a role with more permissions', async () => {
    const { s } = await sessionFor('branch_manager');
    const target = await createUser(t.tenant.id, 'receptionist');
    expect(
      (await s.auth(api().patch(`/api/v1/users/${target.id}`)).send({ roleId: roleIds.owner }))
        .status,
    ).toBe(403);
    // Accountant role holds invoices.approve which branch managers do not have.
    expect(
      (await s.auth(api().patch(`/api/v1/users/${target.id}`)).send({ roleId: roleIds.accountant }))
        .status,
    ).toBe(403);
    const create = await s.auth(api().post('/api/v1/users')).send({
      name: 'New Owner',
      email: `o-${Date.now()}@x.test`,
      password: 'Passw0rd-long',
      roleId: roleIds.owner,
    });
    expect(create.status).toBe(403);
  });

  it('a user with roles.edit cannot grant permissions they do not hold', async () => {
    const role = await owner.auth(api().post('/api/v1/roles')).send({
      name: `Role admin ${Date.now()}`,
      permissions: ['roles.view', 'roles.create', 'roles.edit'],
    });
    const user = await createUser(t.tenant.id, { roleId: role.body.id });
    const s = await login(t.slug, user.email);
    const own = await s.auth(api().patch(`/api/v1/roles/${role.body.id}`)).send({
      permissions: ['roles.view', 'roles.create', 'roles.edit', 'settings.edit'],
    });
    expect(own.status).toBe(403);
    const fresh = await s
      .auth(api().post('/api/v1/roles'))
      .send({ name: 'Sneaky', permissions: ['users.delete'] });
    expect(fresh.status).toBe(403);
  });

  it('the owner role cannot be modified and system roles cannot be deleted', async () => {
    expect(
      (await owner.auth(api().patch(`/api/v1/roles/${roleIds.owner}`)).send({ permissions: [] }))
        .status,
    ).toBe(403);
    expect((await owner.auth(api().delete(`/api/v1/roles/${roleIds.receptionist}`))).status).toBe(
      403,
    );
  });

  it('rejects unknown permissions and portal permissions on staff roles', async () => {
    const unknown = await owner
      .auth(api().post('/api/v1/roles'))
      .send({ name: 'X1', permissions: ['root.everything'] });
    expect(unknown.status).toBe(422);
    const portal = await owner
      .auth(api().post('/api/v1/roles'))
      .send({ name: 'X2', permissions: ['portal.view'] });
    expect(portal.status).toBe(400);
  });

  it('users cannot change their own role or disable themselves', async () => {
    const me = await owner.auth(api().get('/api/v1/auth/me'));
    const id = me.body.user.id;
    expect(
      (await owner.auth(api().patch(`/api/v1/users/${id}`)).send({ roleId: roleIds.receptionist }))
        .status,
    ).toBe(403);
    expect(
      (await owner.auth(api().patch(`/api/v1/users/${id}`)).send({ status: 'DISABLED' })).status,
    ).toBe(403);
    expect((await owner.auth(api().delete(`/api/v1/users/${id}`))).status).toBe(403);
  });

  it('non-owners cannot modify owner accounts', async () => {
    const { s } = await sessionFor('branch_manager', [t.branch.id]);
    expect(
      (await s.auth(api().patch(`/api/v1/users/${t.owner.id}`)).send({ name: 'Pwned' })).status,
    ).toBe(404); // not in manager's branches
    const unrestricted = await createUser(t.tenant.id, { roleId: roleIds.branch_manager! });
    const s2 = await login(t.slug, unrestricted.email);
    expect(
      (await s2.auth(api().patch(`/api/v1/users/${t.owner.id}`)).send({ name: 'Pwned' })).status,
    ).toBe(403);
    expect(
      (
        await s2
          .auth(api().post(`/api/v1/users/${t.owner.id}/reset-password`))
          .send({ password: 'Takeover-123' })
      ).status,
    ).toBe(403);
  });

  it('keeps at least one active owner', async () => {
    const t2 = await createTenant('lastowner');
    const ownerSession = await login(t2.slug, t2.email);
    const second = await createUser(t2.tenant.id, 'owner');
    const s = await login(t2.slug, second.email);
    expect(
      (await s.auth(api().patch(`/api/v1/users/${t2.owner.id}`)).send({ status: 'DISABLED' }))
        .status,
    ).toBe(200);
    const roles = await prisma.role.findMany({ where: { tenantId: t2.tenant.id } });
    const recept = roles.find((r) => r.key === 'receptionist')!.id;
    // The remaining owner cannot demote themself, so the workspace always keeps an owner.
    expect(
      (await s.auth(api().patch(`/api/v1/users/${second.id}`)).send({ roleId: recept })).status,
    ).toBe(403);
    expect((await ownerSession.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
  });
});

describe('branch restrictions', () => {
  it('branch-restricted managers only see and manage users of their branches', async () => {
    const other = await prisma.branch.create({
      data: { tenantId: t.tenant.id, code: `B${Date.now() % 100000}`, name: 'Other branch' },
    });
    const outsider = await createUser(t.tenant.id, 'receptionist', { branchIds: [other.id] });
    const insider = await createUser(t.tenant.id, 'receptionist', { branchIds: [t.branch.id] });
    const { s } = await sessionFor('branch_manager', [t.branch.id]);

    const list = await s.auth(api().get('/api/v1/users?pageSize=100'));
    const ids = list.body.data.map((u: { id: string }) => u.id);
    expect(ids).toContain(insider.id);
    expect(ids).not.toContain(outsider.id);
    expect(
      (await s.auth(api().patch(`/api/v1/users/${outsider.id}`)).send({ name: 'Xy' })).status,
    ).toBe(404);
    // Cannot move a user into a branch they do not manage, nor make them unrestricted.
    expect(
      (await s.auth(api().patch(`/api/v1/users/${insider.id}`)).send({ branchIds: [other.id] }))
        .status,
    ).toBe(403);
    expect(
      (await s.auth(api().patch(`/api/v1/users/${insider.id}`)).send({ branchIds: [] })).status,
    ).toBe(400);
    // Cannot see or delete branches outside their scope.
    const branches = await s.auth(api().get('/api/v1/branches'));
    expect(branches.body.data.map((b: { id: string }) => b.id)).toEqual([t.branch.id]);
    expect((await s.auth(api().delete(`/api/v1/branches/${t.branch.id}`))).status).toBe(403);
  });

  it('refuses to delete a branch with assigned users (would widen their access)', async () => {
    const br = await owner
      .auth(api().post('/api/v1/branches'))
      .send({ code: `D${Date.now() % 100000}`, name: 'Doomed' });
    await createUser(t.tenant.id, 'receptionist', { branchIds: [br.body.id] });
    const res = await owner.auth(api().delete(`/api/v1/branches/${br.body.id}`));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BRANCH_IN_USE');
  });
});

describe('plan limits', () => {
  it('enforces the branch and user limits of the plan', async () => {
    const small = await createTenant('small', 'starter'); // 1 branch, 3 users
    const s = await login(small.slug, small.email);
    const br = await s.auth(api().post('/api/v1/branches')).send({ code: 'TWO', name: 'Second' });
    expect(br.status).toBe(402);
    expect(br.body.error.code).toBe('PLAN_LIMIT_REACHED');
    const role = (
      await prisma.role.findFirstOrThrow({
        where: { tenantId: small.tenant.id, key: 'receptionist' },
      })
    ).id;
    const mk = (i: number) =>
      s
        .auth(api().post('/api/v1/users'))
        .send({
          name: `U${i}`,
          email: `u${i}@small.test`,
          password: 'Passw0rd-long',
          roleId: role,
        });
    expect((await mk(1)).status).toBe(201);
    expect((await mk(2)).status).toBe(201);
    expect((await mk(3)).status).toBe(402);
  });
});
