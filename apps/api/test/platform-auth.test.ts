/**
 * Platform console sign-in: mandatory two-step verification, lockout, session rotation and
 * expiry, and strict separation between operator and workspace credentials.
 */
import { authenticator } from 'otplib';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { isAllowed, parseAllowlist } from '../src/middleware/ip-allowlist.js';
import { api, createTenant, login, PASSWORD } from './helpers.js';
import {
  createOperator,
  currentCode,
  PLATFORM,
  platformLogin,
  platformSessionFrom,
} from './platform-helpers.js';

describe('operator sign-in', () => {
  it('makes a new operator set up an authenticator app before any session exists', async () => {
    const op = await createOperator('SUPPORT', { enrolled: false });
    const step1 = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: op.email, password: PASSWORD });
    expect(step1.status).toBe(200);
    expect(step1.body.step).toBe('setupRequired');
    expect(step1.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(step1.headers['set-cookie']).toBeUndefined();
    expect(await prisma.platformSession.count({ where: { platformUserId: op.id } })).toBe(0);

    const wrong = await api()
      .post(`${PLATFORM}/auth/login/verify`)
      .send({ challengeToken: step1.body.challengeToken, code: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CODE');

    const step2 = await api()
      .post(`${PLATFORM}/auth/login/verify`)
      .send({
        challengeToken: step1.body.challengeToken,
        code: authenticator.generate(step1.body.secret),
      });
    expect(step2.status).toBe(200);
    expect(step2.body.operator).toMatchObject({ role: 'SUPPORT', twoFactorEnabled: true });
    expect(step2.body.permissions).toContain('support.reply');
    expect(step2.body.permissions).not.toContain('operators.manage');
    const s = platformSessionFrom(step2, op.id);
    expect(s.cookies.some((c) => c.startsWith('lf_prt='))).toBe(true);

    // The setup challenge cannot be used again once two-step verification is on.
    const again = await api()
      .post(`${PLATFORM}/auth/login/verify`)
      .send({ challengeToken: step1.body.challengeToken, code: await currentCode(op.id) });
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('CHALLENGE_EXPIRED');

    const audit = await prisma.auditLog.findMany({
      where: { actorPlatformUserId: op.id },
      select: { action: true, tenantId: true },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'platform.auth.login_failed',
        'platform.auth.2fa_enabled',
        'platform.auth.login',
      ]),
    );
    expect(audit.every((a) => a.tenantId === null)).toBe(true);
  });

  it('asks enrolled operators for a code and rejects a replayed code', async () => {
    const op = await createOperator();
    const step1 = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: op.email, password: PASSWORD });
    expect(step1.body).toEqual({ step: 'codeRequired', challengeToken: expect.any(String) });
    const code = await currentCode(op.id);
    const ok = await api()
      .post(`${PLATFORM}/auth/login/verify`)
      .send({ challengeToken: step1.body.challengeToken, code });
    expect(ok.status).toBe(200);
    const replay = await api()
      .post(`${PLATFORM}/auth/login/verify`)
      .send({ challengeToken: step1.body.challengeToken, code });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('INVALID_CODE');
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const op = await createOperator();
    const unknown = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: 'nobody@platform.test', password: PASSWORD });
    const wrong = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: op.email, password: 'Wrong-horse-11' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('locks the account after repeated failures', async () => {
    const op = await createOperator();
    for (let i = 0; i < env.LOGIN_MAX_ATTEMPTS; i++) {
      await api()
        .post(`${PLATFORM}/auth/login`)
        .send({ email: op.email, password: 'Wrong-horse-11' });
    }
    const locked = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: op.email, password: PASSWORD });
    expect(locked.status).toBe(423);
    // Without the right password, a locked account answers exactly like an unknown address.
    const lockedWrong = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: op.email, password: 'Wrong-horse-11' });
    const unknown = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: `nobody-${op.id}@example.com`, password: 'Wrong-horse-11' });
    expect(lockedWrong.status).toBe(401);
    expect(lockedWrong.body.error).toMatchObject({
      code: unknown.body.error.code,
      message: unknown.body.error.message,
    });
  });

  it('refuses disabled operators', async () => {
    const op = await createOperator();
    const s = await platformLogin(op);
    await prisma.platformUser.update({ where: { id: op.id }, data: { isActive: false } });
    expect((await s.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);
    const res = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: op.email, password: PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe('operator sessions', () => {
  it('rotates the refresh token and ends the session when an old token is replayed', async () => {
    const op = await createOperator();
    const s = await platformLogin(op);
    const refresh = (cookies: string[], csrf: string) =>
      api()
        .post(`${PLATFORM}/auth/refresh`)
        .set('Cookie', cookies.join('; '))
        .set('X-CSRF-Token', csrf);

    expect((await refresh(s.cookies, 'wrong')).status).toBe(403);
    const r1 = await refresh(s.cookies, s.csrf);
    expect(r1.status).toBe(200);
    const s1 = platformSessionFrom(r1, op.id);
    expect((await s1.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(200);

    // Replaying the first token after the grace window counts as theft.
    await prisma.platformSession.updateMany({
      where: { platformUserId: op.id },
      data: { rotatedAt: new Date(Date.now() - 60_000) },
    });
    const replay = await refresh(s.cookies, s.csrf);
    expect(replay.status).toBe(401);
    expect((await s1.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);
    expect(
      await prisma.auditLog.count({ where: { action: 'platform.auth.refresh_token_reuse' } }),
    ).toBeGreaterThan(0);
  });

  it('signs an idle console out', async () => {
    const op = await createOperator();
    const s = await platformLogin(op);
    await prisma.platformSession.updateMany({
      where: { platformUserId: op.id },
      data: { lastUsedAt: new Date(Date.now() - (env.PLATFORM_IDLE_MINUTES + 1) * 60_000) },
    });
    const res = await s.auth(api().get(`${PLATFORM}/auth/me`));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_IDLE_TIMEOUT');
  });

  it('signs out, and a password change ends the other sessions', async () => {
    const op = await createOperator();
    const a = await platformLogin(op);
    const b = await platformLogin(op);
    const change = await a
      .auth(api().post(`${PLATFORM}/auth/password/change`))
      .send({ currentPassword: PASSWORD, newPassword: 'Another-horse-77' });
    expect(change.status).toBe(204);
    expect((await a.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(200);
    expect((await b.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);

    const out = await api()
      .post(`${PLATFORM}/auth/logout`)
      .set('Cookie', a.cookies.join('; '))
      .set('X-CSRF-Token', a.csrf);
    expect(out.status).toBe(204);
    expect((await a.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);
  });
});

describe('separation of operator and workspace credentials', () => {
  it('rejects a workspace token on the platform API and an operator token on the workspace API', async () => {
    const t = await createTenant('sep');
    const owner = await login(t.slug, t.email);
    const op = await createOperator();
    const s = await platformLogin(op);

    expect((await owner.auth(api().get(`${PLATFORM}/auth/me`))).status).toBe(401);
    expect((await s.auth(api().get('/api/v1/auth/me'))).status).toBe(401);
    expect((await s.auth(api().get('/api/v1/customers'))).status).toBe(401);
  });

  it('does not accept workspace passwords for operators of the same email', async () => {
    const t = await createTenant('sep2');
    const res = await api()
      .post(`${PLATFORM}/auth/login`)
      .send({ email: t.email, password: PASSWORD });
    expect(res.status).toBe(401);
  });
});

describe('client address allow list', () => {
  it('matches exact addresses and ranges, including IPv4-mapped addresses', () => {
    const list = parseAllowlist(['203.0.113.7', '198.51.100.0/24', '2001:db8::/32']);
    expect(isAllowed(list, '203.0.113.7')).toBe(true);
    expect(isAllowed(list, '::ffff:198.51.100.42')).toBe(true);
    expect(isAllowed(list, '2001:db8::1')).toBe(true);
    expect(isAllowed(list, '203.0.113.8')).toBe(false);
    expect(isAllowed(list, undefined)).toBe(false);
    expect(() => parseAllowlist(['10.0.0.0/33'])).toThrow();
    expect(() => parseAllowlist(['not-an-ip'])).toThrow();
  });
});
