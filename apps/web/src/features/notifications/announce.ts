import i18n from '@/i18n';
import { toast } from 'sonner';
import { formatDate, formatDateTime, type FormatSettings } from '@/lib/format';
import type { NotificationDto } from '@/lib/types';
import { notificationText } from './notification-text';
import {
  browserNotificationsSupported,
  readNotificationPrefs,
  shouldToast,
} from './notification-prefs';

/**
 * Announces a notification that just arrived over the real-time channel, following this
 * device's preferences: a toast in the app and, while the tab is in the background, a system
 * notification. `open` navigates inside the app.
 */
export function announceNotification(
  n: NotificationDto,
  open: (link: string) => void,
  settings: Omit<FormatSettings, 'locale'> = {
    timezone: 'Africa/Dar_es_Salaam',
    dateFormat: 'dd/MM/yyyy',
  },
) {
  const prefs = readNotificationPrefs();
  const s: FormatSettings = { ...settings, locale: i18n.language };
  const { title, body } = notificationText(i18n.t.bind(i18n), n, {
    date: (v) => formatDate(v, s),
    dateTime: (v) => formatDateTime(v, s),
  });
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

  if (
    hidden &&
    prefs.browser &&
    browserNotificationsSupported() &&
    Notification.permission === 'granted'
  ) {
    try {
      const sys = new Notification(title, { body: body ?? undefined, tag: n.id });
      sys.onclick = () => {
        window.focus();
        if (n.link) open(n.link);
        sys.close();
      };
      return;
    } catch {
      // Some mobile browsers only allow notifications from a service worker; fall back to a toast.
    }
  }

  if (!shouldToast(prefs.toasts, n.severity)) return;
  const show =
    n.severity === 'critical'
      ? toast.error
      : n.severity === 'warning'
        ? toast.warning
        : n.severity === 'success'
          ? toast.success
          : toast.info;
  show(title, {
    description: body ?? undefined,
    ...(n.link
      ? { action: { label: i18n.t('notifications.open_link'), onClick: () => open(n.link!) } }
      : {}),
  });
}
