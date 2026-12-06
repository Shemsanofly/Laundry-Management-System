import * as React from 'react';

/**
 * How new notifications announce themselves on this device. Stored in localStorage: it is a
 * per-device choice (a shared reception PC may want quieter alerts than a manager's phone).
 */
export type ToastLevel = 'all' | 'important' | 'off';

export interface NotificationPrefs {
  /** Pop-up toasts in the app: every notification, warnings and critical only, or none. */
  toasts: ToastLevel;
  /** System (browser) notifications while the tab is in the background. */
  browser: boolean;
}

const KEY = 'lf.notificationPrefs';
const DEFAULTS: NotificationPrefs = { toasts: 'important', browser: false };
const listeners = new Set<() => void>();

function parsePrefs(stored: string | null): NotificationPrefs {
  try {
    const raw = JSON.parse(stored || '{}') as Partial<NotificationPrefs>;
    return {
      toasts: raw.toasts === 'all' || raw.toasts === 'off' ? raw.toasts : DEFAULTS.toasts,
      browser: raw.browser === true,
    };
  } catch {
    return DEFAULTS;
  }
}

export function readNotificationPrefs(): NotificationPrefs {
  return parsePrefs(localStorage.getItem(KEY));
}

export function writeNotificationPrefs(next: Partial<NotificationPrefs>) {
  localStorage.setItem(KEY, JSON.stringify({ ...readNotificationPrefs(), ...next }));
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useNotificationPrefs(): NotificationPrefs {
  // Subscribe to the stored string (stable between writes), then parse it.
  const raw = React.useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(KEY) ?? '',
    () => '',
  );
  return React.useMemo(() => parsePrefs(raw), [raw]);
}

/** Browser notifications are available (secure context and the Notification API). */
export function browserNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;
}

/** Whether a notification of this severity pops up as a toast under the given preference. */
export function shouldToast(level: ToastLevel, severity: string): boolean {
  if (level === 'off') return false;
  if (level === 'all') return true;
  return severity === 'warning' || severity === 'critical';
}
