import type { RequestHandler, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { randomToken, safeEqual } from '../lib/crypto.js';

export const CSRF_COOKIE = 'lf_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export function issueCsrfCookie(res: Response): string {
  const token = randomToken(24);
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false, // must be readable by the SPA to echo in the header (double-submit pattern)
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000,
  });
  return token;
}

export function clearCsrfCookie(res: Response) {
  res.clearCookie(CSRF_COOKIE, { path: '/', secure: env.COOKIE_SECURE, sameSite: 'strict' });
}

/**
 * Double-submit CSRF protection for endpoints authenticated by cookie (refresh/logout).
 * Bearer-token endpoints are not CSRF-exposed and do not need this.
 */
export const requireCsrf: RequestHandler = (req, _res, next) => {
  const cookie = req.cookies?.[CSRF_COOKIE] as string | undefined;
  const header = req.get(CSRF_HEADER);
  if (!cookie || !header || !safeEqual(cookie, header)) {
    throw new AppError(
      403,
      'CSRF_FAILED',
      'Security check failed. Refresh the page and try again.',
    );
  }
  next();
};

// ─── Platform console ────────────────────────────────────────────────────────
// Operators get their own CSRF cookie so that signing out of a workspace in the same browser
// does not break the console, and vice versa.

export const PLATFORM_CSRF_COOKIE = 'lf_pcsrf';

export function issuePlatformCsrfCookie(res: Response, expires: Date): string {
  const token = randomToken(24);
  res.cookie(PLATFORM_CSRF_COOKIE, token, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/',
    expires,
  });
  return token;
}

export function clearPlatformCsrfCookie(res: Response) {
  res.clearCookie(PLATFORM_CSRF_COOKIE, {
    path: '/',
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
  });
}

export const requirePlatformCsrf: RequestHandler = (req, _res, next) => {
  const cookie = req.cookies?.[PLATFORM_CSRF_COOKIE] as string | undefined;
  const header = req.get(CSRF_HEADER);
  if (!cookie || !header || !safeEqual(cookie, header)) {
    throw new AppError(
      403,
      'CSRF_FAILED',
      'Security check failed. Refresh the page and try again.',
    );
  }
  next();
};
