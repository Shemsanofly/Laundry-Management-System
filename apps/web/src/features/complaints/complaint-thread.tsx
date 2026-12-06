import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';
import type { ComplaintDetailDto } from '@/features/portal/types';

/**
 * The conversation of a complaint. The customer's own messages sit on one side and the laundry's
 * on the other; staff also see internal notes, which the API never sends to the portal.
 */
export function ComplaintThread({
  complaint,
  viewer,
  customerLabel,
  laundryLabel,
}: {
  complaint: ComplaintDetailDto;
  viewer: 'staff' | 'customer';
  customerLabel: string;
  laundryLabel: string;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const mine = (fromCustomer: boolean) => (viewer === 'customer' ? fromCustomer : !fromCustomer);
  return (
    <ol className="grid gap-3" aria-label={t('complaints.thread')}>
      <li className="bg-muted/50 rounded-lg border p-3">
        <p className="text-muted-foreground text-xs">
          {t('complaints.openedBy', {
            name: complaint.raisedBy?.name ?? customerLabel,
            date: f.dateTime(complaint.createdAt),
          })}
        </p>
        <p className="mt-1 whitespace-pre-wrap text-sm">{complaint.description}</p>
      </li>
      {complaint.messages.map((m) => (
        <li
          key={m.id}
          className={cn(
            'max-w-[85%] rounded-lg border p-3',
            mine(m.fromCustomer) ? 'bg-primary/5 border-primary/20 ml-auto' : 'bg-card mr-auto',
            m.isInternal && 'border-warning/50 bg-warning/10 border-dashed',
          )}
        >
          <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
            {m.isInternal && <LockIcon className="size-3" aria-hidden />}
            <span className="text-foreground font-medium">
              {m.author?.name ?? (m.fromCustomer ? customerLabel : laundryLabel)}
            </span>
            {m.isInternal && <span>{t('complaints.internalNote')}</span>}
            <span>· {f.dateTime(m.createdAt)}</span>
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm">{m.body}</p>
        </li>
      ))}
      {complaint.resolution && (
        <li className="border-success/40 bg-success/5 rounded-lg border p-3">
          <p className="text-success text-xs font-medium">
            {t('complaints.resolvedOn', {
              date: complaint.resolvedAt ? f.dateTime(complaint.resolvedAt) : '',
            })}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm">{complaint.resolution}</p>
        </li>
      )}
    </ol>
  );
}
