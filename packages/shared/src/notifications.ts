/**
 * Notification contract shared by the API and the web app.
 *
 * Every notification has a two-level `type` (`area.event`, e.g. `order.delayed`). The API stores
 * an English `title`/`body` (used by e-mail and as a fallback) and the values the text needs in
 * `data.params`. The web app renders the text in the reader's language from the locale keys
 * `notificationTypes.<area>.<event>.title` and `.body`, interpolating `{{param}}` placeholders
 * with `params`, and falls back to the stored English text when a key is missing.
 */

export type NotificationSeverityLevel = 'info' | 'success' | 'warning' | 'critical';

/** Interpolation values for a notification's localized text. Strings and numbers only. */
export type NotificationParams = Record<string, string | number>;

/** Kinds of scheduled reminder (stored in the reminder log to send each one once). */
export const REMINDER_KINDS = [
  'order.delayed',
  'collection.upcoming',
  'invoice.overdue',
  'contract.expiring',
] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/** Locale key prefix for a notification type, e.g. `notificationTypes.order.delayed`. */
export function notificationKey(type: string): string {
  return `notificationTypes.${type}`;
}

/**
 * Locale key for a fixed English message from the API or a shared schema, so the web app can
 * show it in the reader's language: `messages.<messageKey(text)>`. Lower-case words joined by
 * underscores; long messages are cut and suffixed with a hash of the whole text.
 */
export function messageKey(message: string): string {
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
