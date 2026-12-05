import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { NAV } from './nav';

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isMac ? '⌘' : 'Ctrl';
  const rows: [string, string[]][] = [
    [t('shortcuts.palette'), [mod, 'K']],
    [t('shortcuts.sidebar'), [mod, 'B']],
    [t('shortcuts.help'), ['?']],
    ...NAV.flatMap((g) => g.items)
      .filter((i) => i.shortcut)
      .map((i): [string, string[]] => [
        t('shortcuts.goTo', { page: t(i.labelKey) }),
        i.shortcut!.split(' '),
      ]),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('shortcuts.title')}</DialogTitle>
          <DialogDescription>{t('shortcuts.description')}</DialogDescription>
        </DialogHeader>
        <ul className="divide-y text-sm">
          {rows.map(([label, keys]) => (
            <li key={label} className="flex items-center justify-between py-2">
              <span>{label}</span>
              <span className="flex gap-1">
                {keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
