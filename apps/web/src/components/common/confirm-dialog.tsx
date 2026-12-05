import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

interface ConfirmOptions {
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => Promise<unknown> | void;
  /** Called when the dialog is dismissed without confirming. */
  onCancel?: () => void;
}

/**
 * Imperative confirmation dialog: `const confirm = useConfirm(); confirm({...})`.
 * The dialog stays open (with a spinner) until onConfirm settles, so failures are visible.
 */
export function useConfirm() {
  const [opts, setOpts] = React.useState<ConfirmOptions | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { t } = useTranslation();

  const dialog = (
    <AlertDialog
      open={Boolean(opts)}
      onOpenChange={(o) => {
        if (!o && !busy) {
          opts?.onCancel?.();
          setOpts(null);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{opts?.title}</AlertDialogTitle>
          {opts?.description && <AlertDialogDescription>{opts.description}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
          <Button
            variant={opts?.destructive ? 'destructive' : 'default'}
            loading={busy}
            onClick={async () => {
              if (!opts) return;
              setBusy(true);
              try {
                await opts.onConfirm();
                setOpts(null);
              } catch {
                /* the caller reports the error; keep the dialog open */
              } finally {
                setBusy(false);
              }
            }}
          >
            {opts?.confirmLabel ?? t('common.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { confirm: setOpts, dialog };
}
