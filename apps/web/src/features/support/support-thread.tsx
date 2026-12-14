import type { SupportMessageDto } from '@linenflow/shared';
import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';

/**
 * The conversation of a support request. The workspace's messages sit on one side and LinenFlow
 * support's on the other. Internal notes only ever reach the platform console (the API never
 * sends them to a workspace), and workspaces see "LinenFlow support" instead of operator names.
 */
export function SupportThread({
  messages,
  viewer,
}: {
  messages: SupportMessageDto[];
  viewer: 'workspace' | 'operator';
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const mine = (fromSupport: boolean) => (viewer === 'operator' ? fromSupport : !fromSupport);
  return (
    <ol className="grid gap-3" aria-label={t('support.thread')}>
      {messages.map((m) => (
        <li
          key={m.id}
          className={cn(
            'max-w-[85%] rounded-lg border p-3',
            mine(m.fromSupport) ? 'bg-primary/5 border-primary/20 ml-auto' : 'bg-card mr-auto',
            m.isInternal && 'border-warning/50 bg-warning/10 border-dashed',
          )}
        >
          <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
            {m.isInternal && <LockIcon className="size-3" aria-hidden />}
            <span className="text-foreground font-medium">
              {m.author?.name ??
                (m.fromSupport ? t('support.linenflowSupport') : t('support.unknownAuthor'))}
            </span>
            {m.isInternal && <span>{t('support.internalNote')}</span>}
            <span>· {f.dateTime(m.createdAt)}</span>
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.body}</p>
        </li>
      ))}
    </ol>
  );
}
