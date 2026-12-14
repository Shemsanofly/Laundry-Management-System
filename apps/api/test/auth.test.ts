import jwt from 'jsonwebtoken';
import { authenticator } from 'otplib';
import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import {
  PASSWORD,
  api,
  cookieValue,
  createTenant,
  createUser,
  login,
  sessionFrom,
} from './helpers.js';
import { outbox } from './setup.js';

let t: Awaited<ReturnType<typeof createTenant>>;

beforeAll(async () => {
  t = await createTenant('auth');
});

function refresh(cookies: string[], csrf: string) {
  return api()
    .post('/api/v1/auth/refresh')
    .set('Cookie', cookies.join('; '))
    .set('X-CSRF-Token', csrf);
}

describe('login', () => {
  it('signs in and returns the session payload without exposing the refresh token', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: t.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.refreshToken).toBeUndefined();
    expect(res.body.user.role.key).toBe('owner');
    expect(res.body.user.permissions).toContain('users.create');
    expect(res.body.tenant.settings.defaultCurrency).toBe('TZS');
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const rt = cookies.find((c) => c.startsWith('lf_rt='))!;
    expect(rt).toMatch(/HttpOnly/i);
    expect(rt).toMatch(/SameSite=Strict/i);
    expect(rt).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('gives the same error for unknown workspace, unknown email and wrong password', async () => {
    const attempts = [
      { workspace: 'no-such-workspace', email: t.email, password: PASSWORD },
      { workspace: t.slug, email: 'nobody@example.test', password: PASSWORD },
      { workspace: t.slug, email: t.email, password: 'wrong-password-1' },
    ];
    for (const body of attempts) {
      const res = await api().post('/api/v1/auth/login').send(body);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    }
  });

  it('validates input', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: 'X Y', email: 'not-an-email' });
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['workspace', 'email', 'password']),
    );
  });

  it('locks the account after repeated failures, even for the correct password', async () => {
    const user = await createUser(t.tenant.id, 'receptionist');
    for (let i = 0; i < 5; i++) {
      await api()
        .post('/api/v1/auth/login')
        .send({ workspace: t.slug, email: user.email, password: 'wrong-password-1' });
    }
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: user.email, password: PASSWORD });
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
    // Without the right password, a locked account answers like an unknown address.
    const wrong = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: user.email, password: 'wrong-password-1' });
    const unknown = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: `nobody-${user.id}@example.com`, password: 'x-wrong-1' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toMatchObject({
      code: unknown.body.error.code,
      message: unknown.body.error.message,
    });
    const log = await prisma.auditLog.findFirst({
      where: { entityId: user.id, action: 'auth.account_locked' },
    });
    expect(log).not.toBeNull();

    // An administrator can unlock it.
    const owner = await login(t.slug, t.email);
    const unlock = await owner.auth(api().post(`/api/v1/users/${user.id}/unlock`));
    expect(unlock.status).toBe(204);
    const ok = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: user.email, password: PASSWORD });
    expect(ok.status).toBe(200);
  });

  it('rejects disabled users', async () => {
    const user = await createUser(t.tenant.id, 'receptionist');
    await prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });
});

describe('access tokens', () => {
  it('requires a bearer token', async () => {
    const res = await api().get('/api/v1/auth/me');
    expect(res.status).toBe(401);
  });

  it('rejects tokens signed with another secret or algorithm', async () => {
    const s = await login(t.slug, t.email);
    const claims = jwt.decode(s.token) as jwt.JwtPayload;
    const forged = jwt.sign({ ...claims }, 'some-other-secret-that-is-long-enough-0000');
    expect(
      (await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${forged}`)).status,
    ).toBe(401);
    const none = jwt.sign({ ...claims }, '', { algorithm: 'none' });
    expect((await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${none}`)).status).toBe(
      401,
    );
  });

  it('stops working immediately when the user is disabled', async () => {
    const user = await createUser(t.tenant.id, 'accountant');
    const s = await login(t.slug, user.email);
    expect((await s.auth(api().get('/api/v1/auth/me'))).status).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });
    const res = await s.auth(api().get('/api/v1/auth/me'));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('rejects a valid signature whose session belongs to another user', async () => {
    const a = await login(t.slug, t.email);
    const other = await createUser(t.tenant.id, 'accountant');
    const claims = jwt.decode(a.token) as jwt.JwtPayload;
    const forged = jwt.sign({ tid: claims.tid, sid: claims.sid }, env.jwtAccessSecret, {
      subject: other.id,
      issuer: 'linenflow',
      audience: 'linenflow:tenant',
      expiresIn: 60,
    });
    expect(
      (await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${forged}`)).status,
    ).toBe(401);
  });
});

describe('refresh token rotation', () => {
  it('requires the CSRF header', async () => {
    const s = await login(t.slug, t.email);
    const res = await api().post('/api/v1/auth/refresh').set('Cookie', s.cookies.join('; '));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_FAILED');
  });

  it('rotates tokens and revokes the whole session when an old token is replayed', async () => {
    const s = await login(t.slug, t.email);
    const r1 = await refresh(s.cookies, s.csrf);
    expect(r1.status).toBe(200);
    const s1 = sessionFrom(r1);
    expect(cookieValue(s1.cookies, 'lf_rt')).not.toBe(cookieValue(s.cookies, 'lf_rt'));

    const r2 = await refresh(s1.cookies, s1.csrf);
    expect(r2.status).toBe(200);
    const s2 = sessionFrom(r2);

    // Replay of the first (rotated, successor already used) token => theft assumed.
    const replay = await refresh(s.cookies, s.csrf);
    expect(replay.status).toBe(401);
    // The legitimate latest token and access token are now dead too.
    expect((await refresh(s2.cookies, s2.csrf)).status).toBe(401);
    expect((await s2.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
    expect(
      await prisma.auditLog.count({
        where: { action: 'auth.refresh_token_reuse', tenantId: t.tenant.id },
      }),
    ).toBeGreaterThan(0);
  });

  it('tolerates a retry of the same token within the grace window (lost response)', async () => {
    const s = await login(t.slug, t.email);
    const first = await refresh(s.cookies, s.csrf);
    expect(first.status).toBe(200);
    const retry = await refresh(s.cookies, s.csrf);
    expect(retry.status).toBe(200);
    const latest = sessionFrom(retry);
    expect((await latest.auth(api().get('/api/v1/auth/me'))).status).toBe(200);
    // The response that was "lost" must no longer be usable.
    const lost = sessionFrom(first);
    expect((await refresh(lost.cookies, lost.csrf)).status).toBe(401);
  });

  it('logout revokes the session and its access token', async () => {
    const s = await login(t.slug, t.email);
    const out = await api()
      .post('/api/v1/auth/logout')
      .set('Cookie', s.cookies.join('; '))
      .set('X-CSRF-Token', s.csrf);
    expect(out.status).toBe(204);
    expect((await s.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
    expect((await refresh(s.cookies, s.csrf)).status).toBe(401);
  });

  it('signs out idle sessions', async () => {
    const s = await login(t.slug, t.email);
    const claims = jwt.decode(s.token) as jwt.JwtPayload;
    await prisma.userSession.update({
      where: { id: claims.sid as string },
      data: { lastUsedAt: new Date(Date.now() - 9 * 3600 * 1000) },
    });
    const res = await refresh(s.cookies, s.csrf);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_IDLE_TIMEOUT');
  });
});

describe('password reset', () => {
  it('emails a single-use link, changes the password and signs out every session', async () => {
    const user = await createUser(t.tenant.id, 'accountant');
    const s = await login(t.slug, user.email);
    outbox.length = 0;
    const req = await api()
      .post('/api/v1/auth/password/forgot')
      .send({ workspace: t.slug, email: user.email });
    expect(req.status).toBe(202);
    const mail = outbox.find((m) => m.to === user.email)!;
    const token = /token=([^\s&]+)/.exec(mail.text)![1]!;

    const reset = await api()
      .post('/api/v1/auth/password/reset')
      .send({ token: decodeURIComponent(token), password: 'Brand-new-pass-7' });
    expect(reset.status).toBe(204);
    expect((await s.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
    const again = await api()
      .post('/api/v1/auth/password/reset')
      .send({ token: decodeURIComponent(token), password: 'Another-pass-88' });
    expect(again.status).toBe(400);
    expect(
      (
        await api()
          .post('/api/v1/auth/login')
          .send({ workspace: t.slug, email: user.email, password: PASSWORD })
      ).status,
    ).toBe(401);
    expect(
      (
        await api()
          .post('/api/v1/auth/login')
          .send({ workspace: t.slug, email: user.email, password: 'Brand-new-pass-7' })
      ).status,
    ).toBe(200);
  });

  it('does not reveal whether an account exists', async () => {
    outbox.length = 0;
    const res = await api()
      .post('/api/v1/auth/password/forgot')
      .send({ workspace: t.slug, email: 'ghost@example.test' });
    expect(res.status).toBe(202);
    expect(outbox).toHaveLength(0);
  });

  it('enforces the password policy', async () => {
    const res = await api()
      .post('/api/v1/auth/password/reset')
      .send({ token: 'x'.repeat(43), password: 'short' });
    expect(res.status).toBe(422);
  });
});

describe('two-factor authentication', () => {
  it('enables TOTP, requires it at sign-in and rejects code replay', async () => {
    const user = await createUser(t.tenant.id, 'accountant');
    const s = await login(t.slug, user.email);
    const setup = await s.auth(api().post('/api/v1/auth/2fa/setup'));
    expect(setup.status).toBe(200);
    expect(setup.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    const secret = setup.body.secret as string;

    const bad = await s.auth(api().post('/api/v1/auth/2fa/enable')).send({ code: '000000' });
    expect(bad.status).toBe(422);
    const enable = await s
      .auth(api().post('/api/v1/auth/2fa/enable'))
      .send({ code: authenticator.generate(secret) });
    expect(enable.status).toBe(204);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.twoFactorSecretEnc).not.toContain(secret); // encrypted at rest

    const first = await api()
      .post('/api/v1/auth/login')
      .send({ workspace: t.slug, email: user.email, password: PASSWORD });
    expect(first.status).toBe(200);
    expect(first.body.twoFactorRequired).toBe(true);
    expect(first.body.accessToken).toBeUndefined();

    // The code used to enable 2FA cannot be replayed within its window.
    const replay = await api()
      .post('/api/v1/auth/login/2fa')
      .send({ challengeToken: first.body.challengeToken, code: authenticator.generate(secret) });
    expect(replay.status).toBe(401);

    await prisma.user.update({ where: { id: user.id }, data: { twoFactorLastUsedStep: 0 } });
    const ok = await api()
      .post('/api/v1/auth/login/2fa')
      .send({ challengeToken: first.body.challengeToken, code: authenticator.generate(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.user.twoFactorEnabled).toBe(true);
  });
});

describe('sessions & profile', () => {
  it('lists and revokes own sessions', async () => {
    const user = await createUser(t.tenant.id, 'accountant');
    const a = await login(t.slug, user.email);
    const b = await login(t.slug, user.email);
    const list = await a.auth(api().get('/api/v1/auth/sessions'));
    expect(list.body.data).toHaveLength(2);
    const other = list.body.data.find((x: { current: boolean }) => !x.current);
    expect((await a.auth(api().delete(`/api/v1/auth/sessions/${other.id}`))).status).toBe(204);
    expect((await b.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
  });

  it('changes password and signs out other sessions', async () => {
    const user = await createUser(t.tenant.id, 'accountant');
    const a = await login(t.slug, user.email);
    const b = await login(t.slug, user.email);
    const wrong = await a
      .auth(api().post('/api/v1/auth/password/change'))
      .send({ currentPassword: 'nope', newPassword: 'Changed-pass-99' });
    expect(wrong.status).toBe(422);
    const res = await a
      .auth(api().post('/api/v1/auth/password/change'))
      .send({ currentPassword: PASSWORD, newPassword: 'Changed-pass-99' });
    expect(res.status).toBe(204);
    expect((await a.auth(api().get('/api/v1/auth/me'))).status).toBe(200);
    expect((await b.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
  });

  it('updates own profile with phone normalisation', async () => {
    const user = await createUser(t.tenant.id, 'accountant');
    const s = await login(t.slug, user.email);
    const res = await s
      .auth(api().patch('/api/v1/auth/me'))
      .send({ name: 'Zawadi', phone: '0712 345 678', locale: 'sw' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ name: 'Zawadi', phone: '+255712345678', locale: 'sw' });
    const bad = await s.auth(api().patch('/api/v1/auth/me')).send({ phone: '12345' });
    expect(bad.status).toBe(422);
  });
});

describe('signup', () => {
  it('provisions a workspace with default roles, a branch and a trial', async () => {
    const res = await api()
      .post('/api/v1/auth/signup')
      .send({
        companyName: 'Nungwi Wash Ltd',
        workspace: `nungwi-${Date.now()}`,
        ownerName: 'Said Ali',
        email: 'said@example.test',
        password: 'Strong-pass-123',
      });
    expect(res.status).toBe(201);
    expect(res.body.user.role.key).toBe('owner');
    expect(res.body.tenant.subscription.status).toBe('TRIALING');
    const roles = await prisma.role.count({ where: { tenantId: res.body.tenant.id } });
    expect(roles).toBe(9);
  });

  it('rejects taken and reserved workspace addresses', async () => {
    const base = {
      companyName: 'X Co',
      ownerName: 'Xa',
      email: 'x@example.test',
      password: 'Strong-pass-123',
    };
    expect(
      (
        await api()
          .post('/api/v1/auth/signup')
          .send({ ...base, workspace: t.slug })
      ).status,
    ).toBe(409);
    expect(
      (
        await api()
          .post('/api/v1/auth/signup')
          .send({ ...base, workspace: 'admin' })
      ).status,
    ).toBe(422);
  });
});
