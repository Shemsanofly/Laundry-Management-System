import { env } from '../config/env.js';
import { hmac, safeEqual } from './crypto.js';

const DAY = 24 * 3600;

/**
 * Signed, expiring URLs for files that must load in <img> tags (which cannot send bearer
 * tokens). Expiry is rounded up to the next day boundary + 1 day so URLs stay cacheable.
 */
export function signedFileUrl(attachmentId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const exp = (Math.floor(now / DAY) + 2) * DAY;
  const sig = hmac(`${attachmentId}.${exp}`, env.fileSigningSecret);
  return `/api/v1/files/${attachmentId}/content?exp=${exp}&sig=${sig}`;
}

export function verifyFileSignature(attachmentId: string, exp: number, sig: string): boolean {
  if (exp < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(hmac(`${attachmentId}.${exp}`, env.fileSigningSecret), sig);
}
