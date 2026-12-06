import { notificationKey } from '@linenflow/shared';
import type { TFunction } from 'i18next';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/hooks/use-formatters';
import type { NotificationDto } from '@/lib/types';

type Renderable = Pick<NotificationDto, 'type' | 'title' | 'body' | 'params'>;

export interface DateFormatters {
  date: (v: string) => string;
  dateTime: (v: string) => string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

/** Shows ISO dates in params as local dates (the server sends `yyyy-MM-dd` or ISO instants). */
function localizeParams(params: Record<string, string | number>, fmt?: DateFormatters) {
  if (!fmt) return params;
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) {
    out[k] =
      typeof v === 'string' && DATE_ONLY.test(v)
        ? fmt.date(v)
        : typeof v === 'string' && DATE_TIME.test(v)
          ? fmt.dateTime(v)
          : v;
  }
  return out;
}

/**
 * Text of a notification in the reader's language: `notificationTypes.<type>.title|body`,
 * interpolated with the notification's params (`count` selects plural forms, `context` a
 * variant such as `body_overdue`). Falls back to the English text the server stored.
 */
export function notificationText(
  t: TFunction,
  n: Renderable,
  fmt?: DateFormatters,
): { title: string; body: string | null } {
  const key = notificationKey(n.type);
  const params = localizeParams(n.params ?? {}, fmt);
  const title = t(`${key}.title`, { ...params, defaultValue: n.title });
  // Only notifications that carry a body show one, so a missing optional detail never renders.
  const body = n.body ? t(`${key}.body`, { ...params, defaultValue: n.body }) : null;
  return { title, body };
}

export function useNotificationText() {
  const { t } = useTranslation();
  const f = useFormatters();
  return React.useCallback(
    (n: Renderable) => notificationText(t, n, { date: f.date, dateTime: f.dateTime }),
    [t, f],
  );
}
