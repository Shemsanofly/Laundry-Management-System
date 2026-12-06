import { PrinterIcon } from 'lucide-react';
import * as React from 'react';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { Button } from '@/components/ui/button';

/**
 * Opens an authenticated PDF (labels, receipts) in a new tab for printing. The tab is opened
 * before the request so pop-up blockers allow it; without one the file is downloaded instead.
 */
export async function openPdf(path: string, fallbackName: string) {
  const tab = window.open('', '_blank');
  try {
    const res = await api<Response>(path, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    if (tab) {
      tab.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

export function PrintPdfButton({
  path,
  fileName,
  children,
  variant = 'outline',
  size,
}: {
  path: string;
  fileName: string;
  children: React.ReactNode;
  variant?: React.ComponentProps<typeof Button>['variant'];
  size?: React.ComponentProps<typeof Button>['size'];
}) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      variant={variant}
      size={size}
      loading={busy}
      onClick={() => {
        setBusy(true);
        openPdf(path, fileName)
          .catch((err: unknown) => showApiError(err))
          .finally(() => setBusy(false));
      }}
    >
      <PrinterIcon /> {children}
    </Button>
  );
}
