import { beforeAll, describe, expect, it } from 'vitest';
import { csvCell } from '../src/modules/audit/audit.routes.js';
import { generateOpenApiDocument } from '../src/openapi/registry.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';

// 1×1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;

beforeAll(async () => {
  t = await createTenant('ws');
  owner = await login(t.slug, t.email);
});

describe('workspace settings', () => {
  it('updates profile and settings and records audit entries', async () => {
    const profile = await owner.auth(api().patch('/api/v1/tenant/profile')).send({
      name: 'Stone Town Laundry',
      tin: '123-456-789',
      phone: '+255 24 223 1234',
      brandColor: '#0D9488',
    });
    expect(profile.status).toBe(200);
    expect(profile.body.profile).toMatchObject({
      name: 'Stone Town Laundry',
      phone: '+255242231234',
    });

    const settings = await owner.auth(api().patch('/api/v1/tenant/settings')).send({
      defaultCurrency: 'USD',
      vatEnabled: true,
      vatRatePercent: 18,
      dateFormat: 'yyyy-MM-dd',
    });
    expect(settings.status).toBe(200);
    expect(settings.body.settings).toMatchObject({
      defaultCurrency: 'USD',
      vatEnabled: true,
      vatRatePercent: '18',
    });

    const bad = await owner
      .auth(api().patch('/api/v1/tenant/settings'))
      .send({ timezone: 'Mars/Olympus' });
    expect(bad.status).toBe(400);

    const audit = await owner.auth(api().get('/api/v1/audit-logs?action=tenant.'));
    const actions = audit.body.data.map((a: { action: string }) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['tenant.profile_updated', 'tenant.settings_updated']),
    );
    const change = audit.body.data.find(
      (a: { action: string }) => a.action === 'tenant.settings_updated',
    );
    expect(change.changes.defaultCurrency).toEqual({ from: 'TZS', to: 'USD' });
  });

  it('uploads a logo validated by content, served through a signed URL', async () => {
    const res = await owner.auth(api().post('/api/v1/tenant/logo')).attach('file', PNG, 'logo.png');
    expect(res.status).toBe(200);
    const url: string = res.body.profile.logoUrl;
    expect(url).toMatch(/^\/api\/v1\/files\/.+\/content\?exp=\d+&sig=/);

    const file = await api().get(url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['x-content-type-options']).toBe('nosniff');

    const tampered = await api().get(url.replace(/sig=.{4}/, 'sig=AAAA'));
    expect(tampered.status).toBe(403);

    const removed = await owner.auth(api().delete('/api/v1/tenant/logo'));
    expect(removed.body.profile.logoUrl).toBeNull();
  });

  it('rejects files whose content is not an allowed image, whatever their name', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const res = await owner
      .auth(api().post('/api/v1/tenant/logo'))
      .attach('file', svg, { filename: 'logo.png', contentType: 'image/png' });
    expect(res.status).toBe(415);
    const none = await owner.auth(api().post('/api/v1/tenant/logo'));
    expect(none.status).toBe(400);
  });

  it('reports plan usage and honest integration status', async () => {
    const res = await owner.auth(api().get('/api/v1/tenant/subscription'));
    expect(res.status).toBe(200);
    expect(res.body.usage.users).toBeGreaterThanOrEqual(1);
    const sms = res.body.channels.find((c: { name: string }) => c.name === 'sms');
    expect(sms.enabled).toBe(false);
  });

  it('returns a live overview', async () => {
    await createUser(t.tenant.id, 'driver');
    const res = await owner.auth(api().get('/api/v1/tenant/overview'));
    expect(res.status).toBe(200);
    expect(res.body.counts.activeUsers).toBeGreaterThanOrEqual(2);
    expect(res.body.recentActivity.length).toBeGreaterThan(0);
  });
});

describe('users & roles management', () => {
  it('creates, updates, disables and deletes a user with full audit trail', async () => {
    const role = await owner.auth(api().get('/api/v1/roles'));
    const recept = role.body.data.find((r: { key: string }) => r.key === 'receptionist');
    const created = await owner.auth(api().post('/api/v1/users')).send({
      name: 'Neema',
      email: 'NEEMA@Example.test',
      password: 'Neema-pass-123',
      roleId: recept.id,
      branchIds: [t.branch.id],
      phone: '0773 000 111',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ email: 'neema@example.test', phone: '+255773000111' });
    expect(created.body.branches).toHaveLength(1);

    const dup = await owner
      .auth(api().post('/api/v1/users'))
      .send({
        name: 'Dup',
        email: 'neema@example.test',
        password: 'Neema-pass-123',
        roleId: recept.id,
      });
    expect(dup.status).toBe(409);

    const s = await login(t.slug, 'neema@example.test', 'Neema-pass-123');
    const disabled = await owner
      .auth(api().patch(`/api/v1/users/${created.body.id}`))
      .send({ status: 'DISABLED' });
    expect(disabled.body.status).toBe('DISABLED');
    expect((await s.auth(api().get('/api/v1/auth/me'))).status).toBe(401);

    expect((await owner.auth(api().delete(`/api/v1/users/${created.body.id}`))).status).toBe(204);
    expect((await owner.auth(api().get(`/api/v1/users/${created.body.id}`))).status).toBe(404);
    // Email can be reused after deletion.
    const again = await owner
      .auth(api().post('/api/v1/users'))
      .send({
        name: 'Neema 2',
        email: 'neema@example.test',
        password: 'Neema-pass-123',
        roleId: recept.id,
      });
    expect(again.status).toBe(201);

    const trail = await owner.auth(api().get(`/api/v1/audit-logs?entityId=${created.body.id}`));
    expect(trail.body.data.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['user.created', 'user.disabled', 'user.deleted']),
    );
  });

  it('paginates, searches and sorts users server-side', async () => {
    const res = await owner.auth(
      api().get('/api/v1/users?pageSize=2&page=1&sortBy=email&sortOrder=asc'),
    );
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta.total).toBeGreaterThanOrEqual(3);
    const emails = res.body.data.map((u: { email: string }) => u.email);
    expect([...emails].sort()).toEqual(emails);
    const search = await owner.auth(api().get('/api/v1/users?search=neema'));
    expect(search.body.data.every((u: { email: string }) => u.email.includes('neema'))).toBe(true);
  });

  it('creates and edits a custom role, refuses deletion while in use', async () => {
    const created = await owner
      .auth(api().post('/api/v1/roles'))
      .send({ name: 'Night shift lead', permissions: ['orders.view', 'production.view'] });
    expect(created.status).toBe(201);
    const updated = await owner
      .auth(api().patch(`/api/v1/roles/${created.body.id}`))
      .send({ permissions: ['orders.view', 'orders.edit'] });
    expect(updated.body.permissions).toEqual(['orders.edit', 'orders.view']);
    const user = await createUser(t.tenant.id, { roleId: created.body.id });
    expect((await owner.auth(api().delete(`/api/v1/roles/${created.body.id}`))).status).toBe(409);
    await owner.auth(api().delete(`/api/v1/users/${user.id}`));
    expect((await owner.auth(api().delete(`/api/v1/roles/${created.body.id}`))).status).toBe(204);
    const dupName = await owner.auth(api().post('/api/v1/roles')).send({ name: 'Accountant' });
    expect(dupName.status).toBe(409);
  });

  it('exports the audit log as CSV with formula injection neutralised', async () => {
    const res = await owner.auth(api().get('/api/v1/audit-logs/export'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\r\n')[0]).toContain('timestamp_utc');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });
});

describe('platform', () => {
  it('serves health probes', async () => {
    expect((await api().get('/api/v1/health/live')).body.status).toBe('ok');
    expect((await api().get('/api/v1/health/ready')).body.database).toBe('ok');
  });

  it('returns JSON errors with request ids and security headers', async () => {
    const res = await api().get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const bad = await api()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"broken"');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });

  it('generates a valid OpenAPI document covering the routes', () => {
    const doc = generateOpenApiDocument();
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths ?? {})).toEqual(
      expect.arrayContaining(['/auth/login', '/users/{id}', '/roles', '/tenant/logo']),
    );
  });
});
