import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  profileUpdateSchema,
  resetPasswordSchema,
  signupSchema,
  twoFactorCodeSchema,
  twoFactorDisableSchema,
  twoFactorLoginSchema,
  type AuthTokenResponse,
} from '@linenflow/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ApiRouter } from '../../lib/api-router.js';
import { AppError } from '../../lib/errors.js';
import { isPlatformFlagOn } from '../../lib/platform-flags.js';
import { requestMeta } from '../../lib/request-meta.js';
import { clearCsrfCookie, issueCsrfCookie, requireCsrf } from '../../middleware/csrf.js';
import { loginLimiter, passwordResetLimiter, signupLimiter } from '../../middleware/rate-limit.js';
import { provisionTenant, signupToProvisionInput } from '../tenant/provisioning.js';
import { buildMe } from './session.js';
import * as auth from './auth.service.js';
import {
  idParams,
  loginResponse,
  meResponse,
  sessionsResponse,
  tokenResponse,
  twoFactorSetupResponse,
} from './auth.schemas.js';

export const REFRESH_COOKIE = 'lf_rt';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

function setSessionCookies(res: Response, issued: auth.IssuedSession): AuthTokenResponse {
  res.cookie(REFRESH_COOKIE, issued.refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    expires: issued.refreshTokenExpiresAt,
  });
  issueCsrfCookie(res);
  res.setHeader('Cache-Control', 'no-store');
  const { refreshToken: _rt, refreshTokenExpiresAt: _exp, ...body } = issued;
  return body;
}

function clearSessionCookies(res: Response) {
  res.clearCookie(REFRESH_COOKIE, {
    path: REFRESH_COOKIE_PATH,
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
  });
  clearCsrfCookie(res);
}

export const authRouter = new ApiRouter('/auth', 'Authentication')
  .publicRoute({
    method: 'post',
    path: '/signup',
    summary: 'Create a new laundry business workspace (trial)',
    description:
      'Creates the tenant, default roles, main branch and owner account, then signs the owner in.',
    body: signupSchema,
    response: tokenResponse,
    status: 201,
    middleware: [signupLimiter],
    handler: async ({ req, res, body }) => {
      if (!env.ALLOW_PUBLIC_SIGNUP || !(await isPlatformFlagOn('publicSignup')))
        throw new AppError(403, 'SIGNUP_DISABLED', 'Self-service sign-up is disabled');
      const meta = requestMeta(req);
      await provisionTenant(signupToProvisionInput(body, env.TRIAL_DAYS, meta));
      const issued = await auth.login(
        { workspace: body.workspace, email: body.email, password: body.password },
        meta,
      );
      if ('twoFactorRequired' in issued) throw new Error('unexpected 2FA on new account');
      return setSessionCookies(res, issued);
    },
  })
  .publicRoute({
    method: 'post',
    path: '/login',
    summary: 'Sign in with workspace, email and password',
    description: 'Returns an access token and sets the refresh-token cookie, or a 2FA challenge.',
    body: loginSchema,
    response: loginResponse,
    middleware: [loginLimiter],
    handler: async ({ req, res, body }) => {
      const result = await auth.login(body, requestMeta(req));
      if ('twoFactorRequired' in result) return result;
      return setSessionCookies(res, result);
    },
  })
  .publicRoute({
    method: 'post',
    path: '/login/2fa',
    summary: 'Complete sign-in with a TOTP code',
    body: twoFactorLoginSchema,
    response: tokenResponse,
    middleware: [loginLimiter],
    handler: async ({ req, res, body }) => {
      const issued = await auth.completeTwoFactorLogin(
        body.challengeToken,
        body.code,
        requestMeta(req),
      );
      return setSessionCookies(res, issued);
    },
  })
  .publicRoute({
    method: 'post',
    path: '/refresh',
    summary: 'Rotate the refresh token and obtain a new access token',
    description: 'Authenticated by the HttpOnly refresh cookie. Requires the X-CSRF-Token header.',
    response: tokenResponse,
    middleware: [requireCsrf],
    handler: async ({ req, res }) => {
      const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
      if (!raw)
        throw new AppError(401, 'SESSION_INVALID', 'Session expired. Please sign in again.');
      try {
        return setSessionCookies(res, await auth.refresh(raw, requestMeta(req)));
      } catch (err) {
        if (err instanceof AppError && err.status === 401) clearSessionCookies(res);
        throw err;
      }
    },
  })
  .publicRoute({
    method: 'post',
    path: '/logout',
    summary: 'Sign out and revoke the current session',
    middleware: [requireCsrf],
    handler: async ({ req, res }) => {
      await auth.logout(req.cookies?.[REFRESH_COOKIE] as string | undefined, requestMeta(req));
      clearSessionCookies(res);
    },
  })
  .publicRoute({
    method: 'post',
    path: '/password/forgot',
    summary: 'Request a password reset email',
    description: 'Always responds 202 so that it cannot be used to discover accounts.',
    body: forgotPasswordSchema,
    response: z.object({ message: z.string() }),
    status: 202,
    middleware: [passwordResetLimiter],
    handler: async ({ req, body }) => {
      await auth.requestPasswordReset(body.workspace, body.email, requestMeta(req));
      return { message: 'If the account exists, a reset link has been sent to its email address.' };
    },
  })
  .publicRoute({
    method: 'post',
    path: '/password/reset',
    summary: 'Set a new password with a reset token',
    body: resetPasswordSchema,
    middleware: [passwordResetLimiter],
    handler: async ({ req, body }) => {
      await auth.resetPassword(body.token, body.password, requestMeta(req));
    },
  })
  .route({
    method: 'get',
    path: '/me',
    summary: 'Current user, permissions and workspace',
    audience: 'ANY',
    response: meResponse,
    handler: async ({ auth: a }) => buildMe(a.userId, a.tenantId),
  })
  .route({
    method: 'patch',
    allowWhenInactive: true,
    path: '/me',
    summary: 'Update own profile',
    audience: 'ANY',
    body: profileUpdateSchema,
    response: meResponse,
    handler: async ({ req, auth: a, body }) =>
      auth.updateProfile(a.userId, a.tenantId, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    allowWhenInactive: true,
    path: '/password/change',
    summary: 'Change own password (signs out other sessions)',
    audience: 'ANY',
    body: changePasswordSchema,
    handler: async ({ req, auth: a, body }) => {
      await auth.changePassword(a.userId, a.tenantId, a.sessionId, body, requestMeta(req));
    },
  })
  .route({
    method: 'get',
    path: '/sessions',
    summary: 'List own active sessions',
    audience: 'ANY',
    response: sessionsResponse,
    handler: async ({ auth: a }) => ({
      data: await auth.listSessions(a.userId, a.tenantId, a.sessionId),
    }),
  })
  .route({
    method: 'delete',
    allowWhenInactive: true,
    path: '/sessions/:id',
    summary: 'Revoke one of own sessions',
    audience: 'ANY',
    params: idParams,
    handler: async ({ req, auth: a, params }) => {
      await auth.revokeOwnSession(a.userId, a.tenantId, params.id, requestMeta(req));
    },
  })
  .route({
    method: 'post',
    allowWhenInactive: true,
    path: '/2fa/setup',
    summary: 'Start TOTP two-factor setup (returns QR code)',
    audience: 'ANY',
    response: twoFactorSetupResponse,
    handler: async ({ res, auth: a }) => {
      res.setHeader('Cache-Control', 'no-store');
      return auth.beginTwoFactorSetup(a.userId, a.tenantId);
    },
  })
  .route({
    method: 'post',
    allowWhenInactive: true,
    path: '/2fa/enable',
    summary: 'Confirm TOTP setup with a code',
    audience: 'ANY',
    body: twoFactorCodeSchema,
    handler: async ({ req, auth: a, body }) => {
      await auth.enableTwoFactor(a.userId, a.tenantId, body.code, requestMeta(req));
    },
  })
  .route({
    method: 'post',
    allowWhenInactive: true,
    path: '/2fa/disable',
    summary: 'Disable TOTP (requires password and a current code)',
    audience: 'ANY',
    body: twoFactorDisableSchema,
    handler: async ({ req, auth: a, body }) => {
      await auth.disableTwoFactor(a.userId, a.tenantId, body.password, body.code, requestMeta(req));
    },
  });
