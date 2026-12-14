import {
  changePasswordSchema,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLES,
  platformCodeSchema,
  platformLoginSchema,
  type PlatformSessionResponse,
} from '@linenflow/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { AppError } from '../../../lib/errors.js';
import { PlatformRouter } from '../../../lib/platform-router.js';
import { requestMeta } from '../../../lib/request-meta.js';
import {
  clearPlatformCsrfCookie,
  issuePlatformCsrfCookie,
  requirePlatformCsrf,
} from '../../../middleware/csrf.js';
import { platformLoginLimiter } from '../../../middleware/rate-limit.js';
import * as auth from './platform-auth.service.js';

export const PLATFORM_REFRESH_COOKIE = 'lf_prt';
const REFRESH_COOKIE_PATH = '/api/platform/v1/auth';

const operatorSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(PLATFORM_ROLES),
  twoFactorEnabled: z.boolean(),
});
const sessionSchema = z.object({
  operator: operatorSchema,
  permissions: z.array(z.enum(PLATFORM_PERMISSIONS)),
  accessToken: z.string(),
  accessTokenExpiresAt: z.string(),
});
const loginResponse = z.discriminatedUnion('step', [
  z.object({ step: z.literal('codeRequired'), challengeToken: z.string() }),
  z.object({
    step: z.literal('setupRequired'),
    challengeToken: z.string(),
    otpauthUrl: z.string(),
    qrCodeDataUrl: z.string(),
    secret: z.string(),
  }),
]);

function setSessionCookies(
  res: Response,
  issued: auth.IssuedPlatformSession,
): PlatformSessionResponse {
  res.cookie(PLATFORM_REFRESH_COOKIE, issued.refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    expires: issued.refreshTokenExpiresAt,
  });
  issuePlatformCsrfCookie(res, issued.refreshTokenExpiresAt);
  res.setHeader('Cache-Control', 'no-store');
  const { refreshToken: _rt, refreshTokenExpiresAt: _exp, ...body } = issued;
  return body;
}

function clearSessionCookies(res: Response) {
  res.clearCookie(PLATFORM_REFRESH_COOKIE, {
    path: REFRESH_COOKIE_PATH,
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
  });
  clearPlatformCsrfCookie(res);
}

export const platformAuthRouter = new PlatformRouter('/auth', 'Operator sign-in')
  .publicRoute({
    method: 'post',
    path: '/login',
    summary: 'Operator sign-in, step 1: email and password',
    description:
      'Always answers with a challenge: a code from the authenticator app, or (first sign-in) ' +
      'setting the app up. Two-step verification is mandatory for operators.',
    body: platformLoginSchema,
    response: loginResponse,
    middleware: [platformLoginLimiter],
    handler: async ({ req, res, body }) => {
      res.setHeader('Cache-Control', 'no-store');
      return auth.login(body.email, body.password, requestMeta(req));
    },
  })
  .publicRoute({
    method: 'post',
    path: '/login/verify',
    summary: 'Operator sign-in, step 2: authenticator code',
    body: platformCodeSchema,
    response: sessionSchema,
    middleware: [platformLoginLimiter],
    handler: async ({ req, res, body }) =>
      setSessionCookies(res, await auth.verify(body.challengeToken, body.code, requestMeta(req))),
  })
  .publicRoute({
    method: 'post',
    path: '/refresh',
    summary: 'Rotate the operator refresh token and obtain a new access token',
    description: 'Authenticated by the HttpOnly refresh cookie. Requires the X-CSRF-Token header.',
    response: sessionSchema,
    middleware: [requirePlatformCsrf],
    handler: async ({ req, res }) => {
      const raw = req.cookies?.[PLATFORM_REFRESH_COOKIE] as string | undefined;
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
    summary: 'Sign out of the console',
    middleware: [requirePlatformCsrf],
    handler: async ({ req, res }) => {
      await auth.logout(
        req.cookies?.[PLATFORM_REFRESH_COOKIE] as string | undefined,
        requestMeta(req),
      );
      clearSessionCookies(res);
    },
  })
  .route({
    method: 'get',
    path: '/me',
    summary: 'The signed-in operator and their permissions',
    response: sessionSchema.omit({ accessToken: true, accessTokenExpiresAt: true }),
    handler: ({ operator }) => auth.me(operator.platformUserId, operator.sessionId),
  })
  .route({
    method: 'post',
    path: '/password/change',
    summary: 'Change own password (signs out other sessions)',
    body: changePasswordSchema,
    handler: async ({ req, operator, body }) => {
      await auth.changePassword(
        operator.platformUserId,
        operator.sessionId,
        body,
        requestMeta(req),
      );
    },
  });
