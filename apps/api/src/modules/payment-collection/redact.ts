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

/** A number that reads as a phone number (e.g. 255712345678) is masked like a string one. */
function redactNumber(value: number): number | string {
  const text = String(value);
  const masked = redactString(text);
  return masked === text ? value : masked;
}

/** Redacts one field by its name; `undefined` when the name says nothing about the value. */
function redactByName(name: string, v: unknown): unknown {
  if (SECRET_KEY.test(name) || NAME_KEY.test(name)) return '[REDACTED]';
  if (PHONE_KEY.test(name) && (typeof v === 'string' || typeof v === 'number')) {
    return maskPhone(String(v));
  }
  return undefined;
}

const PAIR_NAME = /^(name|key)$/i;
const PAIR_VALUE = /^value$/i;

export function redactPayload(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number') return redactNumber(value);
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactPayload(v, depth + 1));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 200);
    // Name/Value pairs ({"Name": "PhoneNumber", "Value": 255712345678}) are redacted by the
    // pair's name, like a field of that name.
    const pairName = entries.find(([k, v]) => PAIR_NAME.test(k) && typeof v === 'string')?.[1];
    return Object.fromEntries(
      entries.map(([k, v]) => {
        const byKey = redactByName(k, v);
        if (byKey !== undefined) return [k, byKey];
        if (typeof pairName === 'string' && PAIR_VALUE.test(k)) {
          const byPair = redactByName(pairName.replace(/[^a-z]/gi, ''), v);
          if (byPair !== undefined) return [k, byPair];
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
