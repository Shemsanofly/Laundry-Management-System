import type { StopPhotoDto } from '@linenflow/shared';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/hooks/use-formatters';

/** Signature and hand-over photos of a recorded stop (signed, short-lived image links). */
export function StopProof({
  stop,
}: {
  stop: { signatureUrl: string | null; signedAt: string | null; photos: StopPhotoDto[] };
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  if (!stop.signatureUrl && stop.photos.length === 0) return null;
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,14rem)_1fr]" data-testid="stop-proof">
      {stop.signatureUrl && (
        <figure className="grid gap-1">
          <img
            src={stop.signatureUrl}
            alt={t('logistics.signature.alt')}
            className="h-20 w-full rounded-md border bg-white object-contain"
            loading="lazy"
          />
          {stop.signedAt && (
            <figcaption className="text-muted-foreground text-xs">
              {t('logistics.signature.signedAt', { time: f.dateTime(stop.signedAt) })}
            </figcaption>
          )}
        </figure>
      )}
      {stop.photos.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('logistics.photos.label')}>
          {stop.photos.map((p, i) => (
            <li key={p.id}>
              <a href={p.url} target="_blank" rel="noreferrer noopener">
                <img
                  src={p.url}
                  alt={t('logistics.photos.alt', { n: i + 1 })}
                  className="size-20 rounded-md border object-cover"
                  loading="lazy"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
