import pino from 'pino';
import { env } from '../config/env.js';

/**
 * Structured JSON logger. Sensitive values are redacted at the logger level so that a careless
 * `logger.info({ body })` can never leak credentials.
 */
export const logger = pino({
  level: env.logLevel,
  base: { service: 'linenflow-api', env: env.NODE_ENV },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.currentPassword',
      '*.newPassword',
      '*.passwordHash',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.challengeToken',
      '*.code',
      '*.secret',
      '*.twoFactorSecretEnc',
    ],
    censor: '[REDACTED]',
  },
  ...(env.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' },
        },
      }
    : {}),
});
