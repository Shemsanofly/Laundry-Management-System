/**
 * Redaction of provider callbacks before they are stored (PaymentProviderEvent.payload): phone
 * numbers are masked, payer names and anything that looks like a credential are removed. The
 * stored copy is for audit and troubleshooting; the raw body is never stored or logged.
 */

const PHONE_KEY = /msisdn|phone|mobile/i;
const NAME_KEY = /^(first|last|middle|full|payer|customer|sender|account)_?name$/i;
const SECRET_KEY =
  /(^|_)pin($|_)|password|secret|token|signature|api_?key|authorization|credential/i;
/** Tanzanian numbers in the usual forms: +255…, 255…, 0[67]… (spaces and dashes allowed). */
const TZ_PHONE = /(?:\+?255|\b0)[\s-]?[67]\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/g;
const MAX_DEPTH = 8;
const MAX_STRING = 500;

/** `+255712345678` → `+2557******78`: keeps enough to tell numbers apart, not to dial them. */
export function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `${value.trim().startsWith('+') ? '+' : ''}${digits.slice(0, 4)}${'*'.repeat(
    Math.max(3, digits.length - 6),
  )}${digits.slice(-2)}`;
}

function redactString(value: string): string {
  const masked = value.replace(TZ_PHONE, (m) => maskPhone(m));
  return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
}

export function redactPayload(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactPayload(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 200)
        .map(([k, v]) => {
          if (SECRET_KEY.test(k)) return [k, '[REDACTED]'];
          if (NAME_KEY.test(k)) return [k, '[REDACTED]'];
          if (PHONE_KEY.test(k) && (typeof v === 'string' || typeof v === 'number')) {
            return [k, maskPhone(String(v))];
          }
          return [k, redactPayload(v, depth + 1)];
        }),
    );
  }
  return value;
}

/** Parses a callback body for storage; a body that is not JSON is stored as a note only. */
export function storablePayload(rawBody: Buffer): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(rawBody.toString('utf8'));
    const redacted = redactPayload(parsed);
    return redacted && typeof redacted === 'object' && !Array.isArray(redacted)
      ? (redacted as Record<string, unknown>)
      : { body: redacted };
  } catch {
    return { unparsed: true, bytes: rawBody.length };
  }
}
