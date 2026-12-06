import { messageKey } from '@linenflow/shared';
import i18n from '@/i18n';

/**
 * Server and schema messages in the reader's language.
 *
 * The API and the shared Zod schemas speak English. The web app translates what it shows:
 *  1. an error code with its own text (`errors.<CODE>`, e.g. `errors.NETWORK_ERROR`);
 *  2. otherwise the fixed English message, looked up in `messages.<messageKey(text)>`
 *     (listed by scripts/extract-messages.mjs; a test fails when one lacks Kiswahili);
 *  3. otherwise a message built at runtime, matched against the English templates of that
 *     catalogue ("{{orderNumber}} is already invoiced") and translated with the values it carries;
 *  4. otherwise the text as sent.
 */
export function localizeMessage(message: string): string;
export function localizeMessage(message: string | undefined): string | undefined;
export function localizeMessage(message: string | undefined): string | undefined {
  if (!message) return message;
  const key = `messages.${messageKey(message)}`;
  if (i18n.exists(key)) return i18n.t(key);
  const text = message.trim().replace(/\s+/g, ' ');
  for (const template of messageTemplates()) {
    const match = template.pattern.exec(text);
    if (!match) continue;
    const values = Object.fromEntries(template.names.map((name, i) => [name, match[i + 1]]));
    return i18n.t(`messages.${template.key}`, values);
  }
  return message;
}

interface MessageTemplate {
  key: string;
  pattern: RegExp;
  names: string[];
}
let templates: MessageTemplate[] | null = null;

/** The catalogue's English messages with placeholders, the most specific first. */
function messageTemplates(): MessageTemplate[] {
  if (templates) return templates;
  const bundle = i18n.getResourceBundle('en', 'translation') as
    { messages?: Record<string, unknown> } | undefined;
  const list: (MessageTemplate & { fixed: number })[] = [];
  for (const [key, value] of Object.entries(bundle?.messages ?? {})) {
    if (typeof value !== 'string' || !value.includes('{{')) continue;
    const parts = value.split(/\{\{(\w+)\}\}/);
    const names: string[] = [];
    let source = '^';
    let fixed = 0;
    parts.forEach((part, i) => {
      if (i % 2) {
        names.push(part);
        source += '(.+?)';
      } else {
        fixed += part.length;
        source += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }
    });
    list.push({ key, pattern: new RegExp(`${source}$`), names, fixed });
  }
  templates = list.sort((a, b) => b.fixed - a.fixed);
  return templates;
}

/** Text for an API error: its code's own text when there is one, else its message. */
export function localizeApiError(code: string, message: string): string {
  if (/^[A-Z][A-Z0-9_]+$/.test(code)) {
    const key = `errors.${code}`;
    if (i18n.exists(key)) return i18n.t(key);
  }
  return localizeMessage(message);
}
