import { beforeAll, describe, expect, it } from 'vitest';
import { api, createTenant, login, type Session } from './helpers.js';
import { expectStatus, seedOps, type OpsFixture } from './ops-fixtures.js';

/**
 * PostgreSQL compares text case-sensitively. People expect searches and duplicate checks to
 * ignore letter case, so the API asks for that explicitly; these tests keep it that way.
 */

const today = () => new Date().toISOString().slice(0, 10);

let t: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let f: OpsFixture;

beforeAll(async () => {
  t = await createTenant('txt');
  owner = await login(t.slug, t.email);
  f = await seedOps(owner, 'SHH');
});

describe('letter case', () => {
  it('does not matter when signing in', async () => {
    await expect(login(t.slug.toUpperCase(), t.email.toUpperCase())).resolves.toBeTruthy();
  });

  it('does not matter in list searches or the global search', async () => {
    for (const q of ['hotel shh', 'HOTEL SHH', 'Hotel shh']) {
      const list = expectStatus(
        await owner.auth(api().get(`/api/v1/customers?search=${encodeURIComponent(q)}`)),
        200,
      );
      expect(list.data.map((c: { id: string }) => c.id)).toEqual([f.customerId]);
    }
    const global = expectStatus(await owner.auth(api().get('/api/v1/search?q=hotel%20shh')), 200);
    expect(global.results.map((r: { id: string }) => r.id)).toContain(f.customerId);

    const users = expectStatus(await owner.auth(api().get('/api/v1/users?search=OWNER')), 200);
    expect(users.data.map((u: { email: string }) => u.email)).toContain(t.email);
  });

  it('does not make a role name different', async () => {
    const first = expectStatus(
      await owner
        .auth(api().post('/api/v1/roles'))
        .send({ name: 'Night Lead', permissions: ['orders.view'] }),
      201,
    );
    const dup = await owner
      .auth(api().post('/api/v1/roles'))
      .send({ name: 'night lead', permissions: ['orders.view'] });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ROLE_NAME_TAKEN');

    const other = expectStatus(
      await owner
        .auth(api().post('/api/v1/roles'))
        .send({ name: 'Day Lead', permissions: ['orders.view'] }),
      201,
    );
    const rename = await owner
      .auth(api().patch(`/api/v1/roles/${other.id}`))
      .send({ name: 'NIGHT LEAD' });
    expect(rename.status).toBe(409);
    expect(rename.body.error.code).toBe('ROLE_NAME_TAKEN');
    // Changing only the case of a role's own name is allowed.
    expectStatus(
      await owner.auth(api().patch(`/api/v1/roles/${first.id}`)).send({ name: 'Night lead' }),
      200,
    );
  });

  it('does not make a contract reference different', async () => {
    const contract = (reference: string) =>
      owner.auth(api().post(`/api/v1/customers/${f.customerId}/contracts`)).send({
        reference,
        title: 'Annual linen service',
        startDate: today(),
        priceListId: f.priceListId,
      });
    const first = expectStatus(await contract('Ctr-2026-1'), 201);
    const dup = await contract('CTR-2026-1');
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONTRACT_REFERENCE_TAKEN');

    const second = expectStatus(await contract('CTR-2026-2'), 201);
    const rename = await owner
      .auth(api().patch(`/api/v1/contracts/${second.id}`))
      .send({ reference: 'ctr-2026-1', version: second.version });
    expect(rename.status).toBe(409);
    expect(rename.body.error.code).toBe('CONTRACT_REFERENCE_TAKEN');
    expect(first.reference).toBe('Ctr-2026-1');
  });
});
