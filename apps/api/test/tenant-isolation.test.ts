/**
 * Cross-tenant access attempts. Every request is made by a fully privileged owner of tenant A
 * against identifiers that belong to tenant B. All must fail without revealing B's data.
 */
import { Prisma } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { TENANT_SCOPED_MODELS, tenantDb } from '../src/lib/tenant-db.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';

let a: Awaited<ReturnType<typeof createTenant>>;
let b: Awaited<ReturnType<typeof createTenant>>;
let ownerA: Session;
let bUser: { id: string; email: string };
let bRoleId: string;
let bNotificationId: string;

beforeAll(async () => {
  a = await createTenant('iso-a');
  b = await createTenant('iso-b');
  ownerA = await login(a.slug, a.email);
  bUser = await createUser(b.tenant.id, 'accountant');
  bRoleId = (
    await prisma.role.findFirstOrThrow({ where: { tenantId: b.tenant.id, key: 'receptionist' } })
  ).id;
  bNotificationId = (
    await prisma.notification.create({
      data: { tenantId: b.tenant.id, userId: b.owner.id, type: 'test', title: 'secret of B' },
    })
  ).id;
});

describe('cross-tenant reads', () => {
  it.each([
    ['user', () => `/api/v1/users/${bUser.id}`],
    ['role', () => `/api/v1/roles/${bRoleId}`],
    ['branch', () => `/api/v1/branches/${b.branch.id}`],
  ])('cannot read another tenant %s (404, existence not confirmed)', async (_name, url) => {
    const res = await ownerA.auth(api().get(url()));
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(b.slug);
  });

  it('lists only own users, roles, branches, audit logs and search results', async () => {
    const users = await ownerA.auth(api().get('/api/v1/users?pageSize=100'));
    expect(users.body.data.map((u: { id: string }) => u.id)).not.toContain(bUser.id);
    expect(users.body.data.every((u: { email: string }) => !u.email.includes(b.slug))).toBe(true);

    const roles = await ownerA.auth(api().get('/api/v1/roles'));
    expect(roles.body.data.map((r: { id: string }) => r.id)).not.toContain(bRoleId);

    const branches = await ownerA.auth(api().get('/api/v1/branches'));
    expect(branches.body.data.map((x: { id: string }) => x.id)).toEqual([a.branch.id]);

    const audit = await ownerA.auth(api().get('/api/v1/audit-logs?pageSize=100'));
    expect(
      audit.body.data.every((l: { entityId: string | null }) => l.entityId !== b.tenant.id),
    ).toBe(true);

    const search = await ownerA.auth(
      api().get(`/api/v1/search?q=${encodeURIComponent(bUser.email.slice(0, 10))}`),
    );
    expect(search.body.results.map((r: { id: string }) => r.id)).not.toContain(bUser.id);

    const notifications = await ownerA.auth(api().get('/api/v1/notifications'));
    expect(notifications.body.data.map((n: { id: string }) => n.id)).not.toContain(bNotificationId);
  });

  it('filters by another tenant id return nothing', async () => {
    const res = await ownerA.auth(api().get(`/api/v1/users?roleId=${bRoleId}`));
    expect(res.body.data).toHaveLength(0);
    const audit = await ownerA.auth(api().get(`/api/v1/audit-logs?actorUserId=${b.owner.id}`));
    expect(audit.body.data).toHaveLength(0);
  });
});

describe('cross-tenant writes', () => {
  it('cannot update, delete, reset or unlock another tenant user', async () => {
    expect(
      (await ownerA.auth(api().patch(`/api/v1/users/${bUser.id}`)).send({ name: 'Hacked' })).status,
    ).toBe(404);
    expect((await ownerA.auth(api().delete(`/api/v1/users/${bUser.id}`))).status).toBe(404);
    expect(
      (
        await ownerA
          .auth(api().post(`/api/v1/users/${bUser.id}/reset-password`))
          .send({ password: 'Hacked-pass-123' })
      ).status,
    ).toBe(404);
    expect((await ownerA.auth(api().post(`/api/v1/users/${bUser.id}/unlock`))).status).toBe(404);
    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: bUser.id } });
    expect(unchanged.name).not.toBe('Hacked');
    expect(unchanged.deletedAt).toBeNull();
  });

  it('cannot modify or delete another tenant role or branch', async () => {
    expect(
      (await ownerA.auth(api().patch(`/api/v1/roles/${bRoleId}`)).send({ permissions: [] })).status,
    ).toBe(404);
    expect((await ownerA.auth(api().delete(`/api/v1/roles/${bRoleId}`))).status).toBe(404);
    expect(
      (await ownerA.auth(api().patch(`/api/v1/branches/${b.branch.id}`)).send({ name: 'Hacked' }))
        .status,
    ).toBe(404);
    expect((await ownerA.auth(api().delete(`/api/v1/branches/${b.branch.id}`))).status).toBe(404);
    const perms = await prisma.rolePermission.count({ where: { roleId: bRoleId } });
    expect(perms).toBeGreaterThan(0);
  });

  it('cannot create users with another tenant role or branch', async () => {
    const base = { name: 'Mole', email: 'mole@example.test', password: 'Mole-pass-1234' };
    const withRole = await ownerA
      .auth(api().post('/api/v1/users'))
      .send({ ...base, roleId: bRoleId });
    expect(withRole.status).toBe(400);
    const ownRole = (
      await prisma.role.findFirstOrThrow({ where: { tenantId: a.tenant.id, key: 'receptionist' } })
    ).id;
    const withBranch = await ownerA
      .auth(api().post('/api/v1/users'))
      .send({ ...base, roleId: ownRole, branchIds: [b.branch.id] });
    expect(withBranch.status).toBe(400);
    expect(await prisma.user.count({ where: { email: 'mole@example.test' } })).toBe(0);
  });

  it('cannot assign another tenant role to an own user', async () => {
    const own = await createUser(a.tenant.id, 'accountant');
    const res = await ownerA.auth(api().patch(`/api/v1/users/${own.id}`)).send({ roleId: bRoleId });
    expect(res.status).toBe(400);
  });

  it('cannot mark another tenant notification as read', async () => {
    const res = await ownerA.auth(api().post(`/api/v1/notifications/${bNotificationId}/read`));
    expect(res.status).toBe(404);
    expect(
      (await prisma.notification.findUniqueOrThrow({ where: { id: bNotificationId } })).readAt,
    ).toBeNull();
  });

  it('cannot revoke another tenant session', async () => {
    const bSession = await login(b.slug, b.email);
    const sessions = await bSession.auth(api().get('/api/v1/auth/sessions'));
    const sid = sessions.body.data[0].id;
    expect((await ownerA.auth(api().delete(`/api/v1/auth/sessions/${sid}`))).status).toBe(404);
    expect((await bSession.auth(api().get('/api/v1/auth/me'))).status).toBe(200);
  });

  it('cannot change another tenant settings: writes only touch the caller tenant', async () => {
    await ownerA.auth(api().patch('/api/v1/tenant/profile')).send({ name: 'Renamed A' });
    const bTenant = await prisma.tenant.findUniqueOrThrow({ where: { id: b.tenant.id } });
    expect(bTenant.name).not.toBe('Renamed A');
  });

  it('cannot sign in to another workspace with own credentials', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: b.slug, email: a.email, password: 'Correct-horse-42' });
    expect(res.status).toBe(401);
  });
});

describe('tenantDb scoped client', () => {
  it('cannot read another tenant row even when the where clause names it explicitly', async () => {
    const db = tenantDb(a.tenant.id);
    expect(await db.user.findFirst({ where: { id: bUser.id } })).toBeNull();
    expect(await db.user.findFirst({ where: { id: bUser.id, tenantId: b.tenant.id } })).toBeNull();
    expect(await db.user.findUnique({ where: { id: bUser.id } })).toBeNull();
    expect(await db.user.count({ where: { tenantId: b.tenant.id } })).toBeGreaterThan(0); // forced to A
    const allTenantIds = new Set(
      (await db.user.findMany({ select: { tenantId: true } })).map((u) => u.tenantId),
    );
    expect([...allTenantIds]).toEqual([a.tenant.id]);
  });

  it('cannot update or delete another tenant row', async () => {
    const db = tenantDb(a.tenant.id);
    const { count } = await db.user.updateMany({ where: { id: bUser.id }, data: { name: 'x' } });
    expect(count).toBe(0);
    await expect(
      db.user.update({ where: { id: bUser.id }, data: { name: 'x' } }),
    ).rejects.toThrow();
    await expect(db.branch.delete({ where: { id: b.branch.id } })).rejects.toThrow();
  });

  it('forces the tenant id on create', async () => {
    const db = tenantDb(a.tenant.id);
    const n = await db.notification.create({
      data: { tenantId: b.tenant.id, userId: a.owner.id, type: 'test', title: 'forced' },
    });
    expect(n.tenantId).toBe(a.tenant.id);
  });

  it('registers every model that has a tenantId column', () => {
    const withTenantId = Prisma.dmmf.datamodel.models
      .filter((m) => m.fields.some((f) => f.name === 'tenantId'))
      .map((m) => m.name);
    const missing = withTenantId.filter((m) => !TENANT_SCOPED_MODELS.has(m as Prisma.ModelName));
    // AuditLog is intentionally nullable for platform events but still scoped in tenant context.
    expect(missing).toEqual([]);
  });
});
