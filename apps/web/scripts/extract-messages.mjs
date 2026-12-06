#!/usr/bin/env node
/**
 * Collects the fixed English messages the user can see that come from outside the web app's own
 * locale files: validation messages in the shared Zod schemas (packages/shared/src) and error
 * messages thrown by the API (apps/api/src). The web app shows each in the reader's language
 * through the `messages.<messageKey(text)>` locale keys (see src/lib/messages.ts).
 *
 *   node scripts/extract-messages.mjs           list messages without a Kiswahili translation
 *   node scripts/extract-messages.mjs --json    print every message with its key
 *
 * A message built at runtime (a template literal) is listed with each `${expr}` written as a
 * named placeholder, e.g. `${order.orderNumber} is inactive` → "{{orderNumber}} is inactive"; the
 * app matches the received text against it and passes the values to the translation.
 * `src/i18n/messages.test.ts` runs the same extraction and fails when a translation is missing,
 * so new API or schema messages must be translated in the same change.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '../../..');

/** Same algorithm as `messageKey` in @linenflow/shared (kept here so the script has no build step). */
export function messageKey(message) {
  const text = message.trim().replace(/\s+/g, ' ');
  let slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (slug.length > 60) {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    slug = `${slug.slice(0, 60).replace(/_+$/, '')}_${h.toString(36)}`;
  }
  return slug || 'empty';
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      // Server configuration errors are for operators, never shown in the app.
      if (!['node_modules', 'dist', 'config', 'scripts'].includes(name)) walk(p, out);
    } else if (/\.ts$/.test(name) && !/\.(test|spec|d)\.ts$/.test(name)) out.push(p);
  }
  return out;
}

// A string literal: '…', "…" or `…` (a template literal's ${…} becomes a placeholder).
const STR = String.raw`(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|\x60((?:[^\x60\\$]|\\.|\$\{[^{}\x60]*\}|\$(?!\{))*)\x60)`;
const PATTERNS = [
  // message: '…' (zod options, error details), error: '…' (zod v4)
  // note: '…' (order status-history notes written by the system)
  new RegExp(String.raw`\b(?:message|error|note)\s*:\s*(?:[\w.!]+\s*\?\s*)?${STR}`, 'g'),
  // zod checks with a message as the last argument: .min(1, '…'), .regex(/x/, '…'), .refine(fn, '…')
  new RegExp(
    String.raw`\.(?:min|max|length|regex|email|url|refine|nonempty|startsWith|endsWith|includes|gt|gte|lt|lte|positive|nonnegative|int|multipleOf)\((?:[^()]|\([^()]*\))*?,\s*${STR}\s*\)`,
    'g',
  ),
  // API errors: badRequest('…'), conflict('…'), forbidden('…'), unauthorized('…'), tooManyRequests('…'), limitReached('…')
  new RegExp(
    String.raw`\b(?:badRequest|conflict|forbidden|unauthorized|tooManyRequests|limitReached)\(\s*${STR}`,
    'g',
  ),
  // rate limiters: limiter(minutes, max, 'CODE', '…')
  new RegExp(String.raw`\blimiter\(\s*\d+\s*,\s*\d+\s*,\s*${STR}\s*,\s*${STR}`, 'g'),
  // new AppError(status, 'CODE', '…')
  new RegExp(String.raw`new AppError\(\s*\d+\s*,\s*${STR}\s*,\s*${STR}`, 'g'),
  // default parameters of the error helpers: (message = '…')
  new RegExp(String.raw`\bmessage\s*=\s*${STR}`, 'g'),
];
// notFound('Order') → "Order not found"
const NOT_FOUND = new RegExp(String.raw`\bnotFound\(\s*${STR}\s*\)`, 'g');

/** Placeholder name for an interpolated expression: its last plain name (`order.status` → status). */
function placeholderName(expr) {
  let e = expr.trim().replace(/\s*\?\?.*$/, ''); // a ?? 'fallback' → a
  if (/\?/.test(e)) return 'value'; // a choice between texts
  e = e.replace(/^(?:Math|Number|String)\.\w+\((.*)\)$/, '$1'); // Math.round(n / 1000) → n / 1000
  // Drop trailing method calls: list.map(…).join(', ') → list, x.toFixed(3) → x.
  for (let prev = ''; prev !== e;) {
    prev = e;
    e = e.replace(/\.\w+\((?:[^()]|\([^()]*\))*\)$/, '');
  }
  const call = /^[\w.]+\((.*)\)$/.exec(e); // money(balance) → balance
  if (call) e = call[1];
  if (/[-+*/%]/.test(e)) return /[A-Za-z_]\w*/.exec(e)?.[0] ?? 'value'; // i + 1 → i
  return /([A-Za-z_]\w*)\W*$/.exec(e)?.[1] ?? 'value';
}

function unescape(s) {
  const used = new Map();
  return s
    .replace(/\$\{([^{}]*)\}/g, (_, expr) => {
      const base = placeholderName(expr);
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      return `{{${n > 1 ? base + n : base}}}`;
    })
    .replace(/\\(.)/g, '$1');
}

function lastString(match) {
  // The message is the last captured string group of the match.
  const groups = match.slice(1).filter((g) => g !== undefined);
  return groups.length ? unescape(groups[groups.length - 1]) : null;
}

function looksLikeMessage(s) {
  // A sentence for people, not a code, key, path or format string.
  const words = s.replace(/\{\{\w+\}\}/g, '');
  return (
    /[a-z]/.test(words) &&
    /\s/.test(s) &&
    !/^[a-z]+(\.[a-z_]+)+$/i.test(s) &&
    !/^\{\{\w+\}\}\.[\w.{}]+$/.test(s) && // a path such as `lines.${i}.itemId`
    s.length <= 300
  );
}

/** Every fixed message, as a sorted array of unique English strings. */
export function extractMessages(root = REPO_ROOT) {
  const files = [
    ...walk(path.join(root, 'packages/shared/src')),
    ...walk(path.join(root, 'apps/api/src')),
  ];
  const found = new Set(['Entity not found', 'Resource not found']);
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const re of PATTERNS) {
      for (const m of src.matchAll(re)) {
        const s = lastString(m);
        if (s && looksLikeMessage(s)) found.add(s.trim().replace(/\s+/g, ' '));
      }
    }
    for (const m of src.matchAll(NOT_FOUND)) {
      const s = lastString(m);
      if (s) found.add(`${s} not found`);
    }
  }
  found.delete('Entity not found');
  return [...found].sort();
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') flatten(v, `${prefix}${k}.`, out);
    else out[`${prefix}${k}`] = v;
  }
  return out;
}

/** Messages whose `messages.<key>` entry is missing from a locale file. */
export function missingTranslations(lang, root = REPO_ROOT) {
  const locale = JSON.parse(
    readFileSync(path.join(root, `apps/web/src/i18n/locales/${lang}.json`), 'utf8'),
  );
  const flat = flatten(locale.messages ?? {});
  return extractMessages(root).filter((m) => !(messageKey(m) in flat));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes('--json')) {
    const all = extractMessages();
    console.log(JSON.stringify(Object.fromEntries(all.map((m) => [messageKey(m), m])), null, 1));
  } else {
    const missing = missingTranslations('sw');
    for (const m of missing) console.log(`${messageKey(m)}\t${m}`);
    console.error(`${missing.length} message(s) without a Kiswahili translation`);
    process.exitCode = missing.length ? 1 : 0;
  }
}
