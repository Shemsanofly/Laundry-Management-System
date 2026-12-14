import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { PostgresRateLimitStore } from '../lib/rate-limit-store.js';

const passthrough: RequestHandler = (_req, _res, next) => next();

function limiter(
  name: string,
  windowMinutes: number,
  limit: number,
  code: string,
  message: string,
): RequestHandler {
  if (!env.RATE_LIMIT_ENABLED) return passthrough;
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // RATE_LIMIT_STORE=postgres shares the counters between API instances (memory: per process).
    ...(env.RATE_LIMIT_STORE === 'postgres'
      ? {
          store: new PostgresRateLimitStore(name),
          // A database error lets the request through instead of failing it.
          passOnStoreError: true,
          logger: {
            error: (err: unknown, message?: string) => logger.error({ err }, message),
            warn: (err: unknown, message?: string) => logger.warn({ err }, message),
          },
        }
      : {}),
    handler: (req, res) => {
      res.status(429).json({ error: { code, message, requestId: req.requestId } });
    },
  });
}

// With the default in-memory store each process counts separately. Set RATE_LIMIT_STORE=postgres
// when running several API instances — see docs/DEPLOYMENT.md.
export const globalLimiter = limiter(
  'global',
  5,
  1500,
  'RATE_LIMITED',
  'Too many requests, please slow down.',
);
export const loginLimiter = limiter(
  'login',
  15,
  30,
  'RATE_LIMITED',
  'Too many sign-in attempts. Try again in a few minutes.',
);
export const passwordResetLimiter = limiter(
  'password-reset',
  60,
  10,
  'RATE_LIMITED',
  'Too many reset requests. Try again later.',
);
export const signupLimiter = limiter(
  'signup',
  60,
  10,
  'RATE_LIMITED',
  'Too many sign-up attempts. Try again later.',
);
export const platformLoginLimiter = limiter(
  'platform-login',
  15,
  20,
  'RATE_LIMITED',
  'Too many sign-in attempts. Try again in a few minutes.',
);
/** Every platform console request, per client address. */
export const platformLimiter = limiter(
  'platform',
  5,
  600,
  'RATE_LIMITED',
  'Too many requests, please slow down.',
);
