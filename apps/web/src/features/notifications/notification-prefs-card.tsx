import { BellRingIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  browserNotificationsSupported,
  type ToastLevel,
  useNotificationPrefs,
  writeNotificationPrefs,
} from './notification-prefs';

/** Per-device notification preferences (profile page). */
export function NotificationPrefsCard() {
  const { t } = useTranslation();
  const prefs = useNotificationPrefs();
  const supported = browserNotificationsSupported();
  const [permission, setPermission] = React.useState<NotificationPermission | 'unsupported'>(
    supported ? Notification.permission : 'unsupported',
  );
  const blocked = permission === 'denied';

  async function toggleBrowser(on: boolean) {
    if (!on) return writeNotificationPrefs({ browser: false });
    if (!supported) return;
    const result =
      Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setPermission(result);
    if (result === 'granted') writeNotificationPrefs({ browser: true });
    else toast.error(t('notifications.prefs.browserBlocked'));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRingIcon className="size-4" /> {t('notifications.prefs.title')}
        </CardTitle>
        <CardDescription>{t('notifications.prefs.description')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-1.5 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-4">
          <div>
            <Label htmlFor="notif-toasts">{t('notifications.prefs.toasts')}</Label>
            <p className="text-muted-foreground text-xs">{t('notifications.prefs.toastsHint')}</p>
          </div>
          <Select
            value={prefs.toasts}
            onValueChange={(v) => writeNotificationPrefs({ toasts: v as ToastLevel })}
          >
            <SelectTrigger id="notif-toasts" className="sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('notifications.prefs.toastAll')}</SelectItem>
              <SelectItem value="important">{t('notifications.prefs.toastImportant')}</SelectItem>
              <SelectItem value="off">{t('notifications.prefs.toastOff')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="notif-browser">{t('notifications.prefs.browser')}</Label>
            <p className="text-muted-foreground text-xs">
              {!supported
                ? t('notifications.prefs.browserUnsupported')
                : blocked
                  ? t('notifications.prefs.browserBlocked')
                  : t('notifications.prefs.browserHint')}
            </p>
          </div>
          <Switch
            id="notif-browser"
            checked={prefs.browser && permission === 'granted'}
            disabled={!supported || blocked}
            onCheckedChange={(on) => void toggleBrowser(on)}
          />
        </div>
      </CardContent>
    </Card>
  );
}
