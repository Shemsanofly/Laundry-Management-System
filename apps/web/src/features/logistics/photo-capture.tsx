import { MAX_STOP_PHOTOS } from '@linenflow/shared';
import { CameraIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { downscalePhoto } from './images';

/** Up to three hand-over photos, taken with the camera and shrunk on the phone before saving. */
export function PhotoCapture({
  photos,
  onChange,
}: {
  photos: string[];
  onChange: (photos: string[]) => void;
}) {
  const { t } = useTranslation();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const left = MAX_STOP_PHOTOS - photos.length;

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const added: string[] = [];
    try {
      for (const file of Array.from(files).slice(0, left)) {
        try {
          added.push(await downscalePhoto(file));
        } catch {
          toast.error(t('logistics.photos.unreadable', { name: file.name }));
        }
      }
      if (files.length > left) toast.info(t('logistics.photos.limit', { count: MAX_STOP_PHOTOS }));
      onChange([...photos, ...added]);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="grid gap-2">
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {photos.map((src, i) => (
            <li key={src.slice(-32) + i} className="relative">
              <img
                src={src}
                alt={t('logistics.photos.alt', { n: i + 1 })}
                className="aspect-square w-full rounded-lg border object-cover"
              />
              <Button
                type="button"
                size="icon-sm"
                variant="secondary"
                className="absolute right-1 top-1 rounded-full shadow"
                aria-label={t('logistics.photos.remove', { n: i + 1 })}
                onClick={() => onChange(photos.filter((_, j) => j !== i))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid="stop-photo-input"
        onChange={(e) => void add(e.target.files)}
      />
      <Button
        type="button"
        variant="outline"
        size="lg"
        disabled={left <= 0}
        loading={busy}
        onClick={() => inputRef.current?.click()}
      >
        <CameraIcon />
        {left > 0
          ? t('logistics.photos.add', { count: left })
          : t('logistics.photos.full', { count: MAX_STOP_PHOTOS })}
      </Button>
    </div>
  );
}
