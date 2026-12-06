import { SignatureIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { useFormatters } from '@/hooks/use-formatters';
import type { PortalDeliveryDto } from './types';

/** One hand-over: when, to whom, how many pieces, and the signature captured by the driver. */
export function DeliveryCard({
  delivery: d,
  showOrder = false,
}: {
  delivery: PortalDeliveryDto;
  showOrder?: boolean;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {showOrder && (
            <Link
              to={`/portal/orders/${d.order.id}`}
              className="tabular text-primary font-medium hover:underline"
            >
              {d.order.orderNumber}
            </Link>
          )}
          <span className="tabular text-muted-foreground text-xs">{d.runNumber}</span>
          {d.partial && <Badge variant="warning">{t('portal.deliveries.partial')}</Badge>}
        </div>
        <p className="mt-1 font-medium">
          {d.completedAt ? f.dateTime(d.completedAt) : '—'}
          <span className="text-muted-foreground font-normal">
            {' · '}
            {t('portal.common.pieces', { count: d.pieces })}
          </span>
        </p>
        <p className="text-muted-foreground text-xs">
          {d.recipientName
            ? t('portal.deliveries.receivedBy', { name: d.recipientName })
            : t('portal.deliveries.noRecipient')}
        </p>
      </div>
      {d.signatureUrl ? (
        <figure className="shrink-0">
          <img
            src={d.signatureUrl}
            alt={t('portal.deliveries.signatureAlt', {
              name: d.recipientName ?? t('portal.deliveries.recipient'),
            })}
            className="h-16 w-40 rounded-md border bg-white object-contain p-1"
            loading="lazy"
          />
          {d.signedAt && (
            <figcaption className="text-muted-foreground mt-1 text-center text-[11px]">
              {t('portal.deliveries.signedAt', { date: f.dateTime(d.signedAt) })}
            </figcaption>
          )}
        </figure>
      ) : (
        <span className="text-muted-foreground flex items-center gap-1 text-xs">
          <SignatureIcon className="size-3.5" /> {t('portal.deliveries.noSignature')}
        </span>
      )}
    </div>
  );
}
