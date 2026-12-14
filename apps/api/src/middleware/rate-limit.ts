import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

const passthrough: RequestHandler = (_req, _res, next) => next();

function limiter(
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
    handler: (req, res) => {
      res.status(429).json({ error: { code, message, requestId: req.requestId } });
    },
  });
}

// Note: the in-memory store is per process. When running several API instances, configure a
// shared store (e.g. rate-limit-redis) — see docs/DEPLOYMENT.md.
export const globalLimiter = limiter(
  5,
  1500,
  'RATE_LIMITED',
  'Too many requests, please slow down.',
);
export const loginLimiter = limiter(
  15,
  30,
  'RATE_LIMITED',
  'Too many sign-in attempts. Try again in a few minutes.',
);
export const passwordResetLimiter = limiter(
  60,
  10,
  'RATE_LIMITED',
  'Too many reset requests. Try again later.',
);
export const signupLimiter = limiter(
  60,
  10,
  'RATE_LIMITED',
  'Too many sign-up attempts. Try again later.',
);
export const platformLoginLimiter = limiter(
  15,
  20,
  'RATE_LIMITED',
  'Too many sign-in attempts. Try again in a few minutes.',
);
/** Every platform console request, per client address. */
export const platformLimiter = limiter(
  5,
  600,
  'RATE_LIMITED',
  'Too many requests, please slow down.',
);
