import * as React from 'react';

/** Keystrokes closer together than this come from a scanner, not a person. */
const MAX_GAP_MS = 60;
const MIN_LENGTH = 4;

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * USB and Bluetooth barcode scanners type the code and press Enter. When focus is in a text
 * field the field receives it as usual; elsewhere on the page this hook collects the burst and
 * reports the code.
 */
export function useWedgeScanner(onCode: (code: string) => void, enabled = true) {
  const handler = React.useRef(onCode);
  handler.current = onCode;

  React.useEffect(() => {
    if (!enabled) return;
    let buffer = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const now = e.timeStamp || performance.now();
      if (now - last > MAX_GAP_MS) buffer = '';
      last = now;
      if (e.key === 'Enter') {
        if (buffer.length >= MIN_LENGTH) {
          e.preventDefault();
          handler.current(buffer);
        }
        buffer = '';
        return;
      }
      if (e.key.length === 1) buffer += e.key;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [enabled]);
}
