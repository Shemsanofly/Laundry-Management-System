import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ISSUER = 'linenflow';
const ACCESS_AUDIENCE = 'linenflow:tenant';
const TWO_FACTOR_AUDIENCE = 'linenflow:2fa-challenge';
/** Operator tokens use their own audiences, so a workspace token can never act on the platform. */
const PLATFORM_AUDIENCE = 'linenflow:platform';
const PLATFORM_CHALLENGE_AUDIENCE = 'linenflow:platform-challenge';

export interface AccessTokenClaims {
  sub: string; // user id
  tid: string; // tenant id
  sid: string; // session id
}

export function signAccessToken(claims: AccessTokenClaims): { token: string; expiresAt: Date } {
  const token = jwt.sign({ tid: claims.tid, sid: claims.sid }, env.jwtAccessSecret, {
    algorithm: 'HS256',
    subject: claims.sub,
    issuer: ISSUER,
    audience: ACCESS_AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
  });
  return { token, expiresAt: new Date(Date.now() + env.ACCESS_TOKEN_TTL_SECONDS * 1000) };
}

function readClaims(payload: string | jwt.JwtPayload): AccessTokenClaims | null {
  if (typeof payload === 'string') return null;
  const { sub, tid, sid } = payload as jwt.JwtPayload & { tid?: unknown; sid?: unknown };
  if (typeof sub !== 'string' || typeof tid !== 'string' || typeof sid !== 'string') return null;
  return { sub, tid, sid };
}

export function verifyAccessToken(token: string): AccessTokenClaims | null {
  try {
    const payload = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: ACCESS_AUDIENCE,
    });
    return readClaims(payload);
  } catch {
    return null;
  }
}

/** Short-lived token proving the password step of a 2FA login succeeded. */
export function signTwoFactorChallenge(userId: string, tenantId: string): string {
  return jwt.sign({ tid: tenantId, sid: 'pending' }, env.jwtAccessSecret, {
    algorithm: 'HS256',
    subject: userId,
    issuer: ISSUER,
    audience: TWO_FACTOR_AUDIENCE,
    expiresIn: 300,
  });
}

export function verifyTwoFactorChallenge(
  token: string,
): { userId: string; tenantId: string } | null {
  try {
    const payload = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: TWO_FACTOR_AUDIENCE,
    });
    const claims = readClaims(payload);
    return claims ? { userId: claims.sub, tenantId: claims.tid } : null;
  } catch {
    return null;
  }
}

// ─── Platform operators ──────────────────────────────────────────────────────

export interface PlatformAccessClaims {
  sub: string; // platform user id
  sid: string; // platform session id
}

export function signPlatformAccessToken(claims: PlatformAccessClaims): {
  token: string;
  expiresAt: Date;
} {
  const token = jwt.sign({ sid: claims.sid }, env.jwtAccessSecret, {
    algorithm: 'HS256',
    subject: claims.sub,
    issuer: ISSUER,
    audience: PLATFORM_AUDIENCE,
    expiresIn: env.PLATFORM_ACCESS_TOKEN_TTL_SECONDS,
  });
  return {
    token,
    expiresAt: new Date(Date.now() + env.PLATFORM_ACCESS_TOKEN_TTL_SECONDS * 1000),
  };
}

export function verifyPlatformAccessToken(token: string): PlatformAccessClaims | null {
  try {
    const payload = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: PLATFORM_AUDIENCE,
    });
    if (typeof payload === 'string') return null;
    const { sub, sid } = payload as jwt.JwtPayload & { sid?: unknown };
    if (typeof sub !== 'string' || typeof sid !== 'string') return null;
    return { sub, sid };
  } catch {
    return null;
  }
}

/**
 * Proves the password step of an operator sign-in. `purpose` says what the code completes:
 * `login` (TOTP already set up) or `setup` (first sign-in: the code also confirms enrolment).
 * `pwc` binds the challenge to the password in force, so a password change voids it.
 */
export function signPlatformChallenge(
  platformUserId: string,
  purpose: 'login' | 'setup',
  passwordChangedAt: Date,
): string {
  return jwt.sign({ purpose, pwc: passwordChangedAt.getTime() }, env.jwtAccessSecret, {
    algorithm: 'HS256',
    subject: platformUserId,
    issuer: ISSUER,
    audience: PLATFORM_CHALLENGE_AUDIENCE,
    expiresIn: purpose === 'setup' ? 600 : 300,
  });
}

export function verifyPlatformChallenge(
  token: string,
): { platformUserId: string; purpose: 'login' | 'setup'; passwordChangedAt: number } | null {
  try {
    const payload = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: PLATFORM_CHALLENGE_AUDIENCE,
    });
    if (typeof payload === 'string') return null;
    const { sub, purpose, pwc } = payload as jwt.JwtPayload & { purpose?: unknown; pwc?: unknown };
    if (typeof sub !== 'string' || (purpose !== 'login' && purpose !== 'setup')) return null;
    if (typeof pwc !== 'number') return null;
    return { platformUserId: sub, purpose, passwordChangedAt: pwc };
  } catch {
    return null;
  }
}
