import { useMutation } from '@tanstack/react-query';
import { DownloadIcon, type LucideIcon } from 'lucide-react';
import type * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';

/** A headline figure on the portal overview; links to the list behind it. */
export function StatCard({
  label,
  value,
  icon: Icon,
  to,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  icon: LucideIcon;
  to?: string;
  tone?: 'warning' | 'success';
}) {
  const body = (
    <Card className={cn('h-full transition-colors', to && 'hover:border-primary/40')}>
      <CardContent className="flex items-center gap-3 p-4">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg',
            tone === 'warning'
              ? 'bg-warning/15 dark:text-warning text-[oklch(0.5_0.12_65)]'
              : tone === 'success'
                ? 'bg-success/12 text-success'
                : 'bg-primary/10 text-primary',
          )}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="tabular text-2xl font-semibold leading-none">{value}</p>
          <p className="text-muted-foreground mt-1 truncate text-sm">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
  return to ? (
    <Link
      to={to}
      className="focus-visible:ring-ring/40 rounded-xl outline-none focus-visible:ring-[3px]"
    >
      {body}
    </Link>
  ) : (
    body
  );
}

/** Downloads a PDF from a portal endpoint. */
export function PdfButton({
  path,
  query,
  fallbackName,
  label,
  size = 'sm',
  variant = 'outline',
}: {
  path: string;
  query?: Record<string, string>;
  fallbackName: string;
  label?: string;
  size?: 'sm' | 'default';
  variant?: 'outline' | 'ghost' | 'default';
}) {
  const { t } = useTranslation();
  const pdf = useMutation({
    mutationFn: () => download(path, query, fallbackName),
    onError: (err) => showApiError(err),
  });
  return (
    <Button
      variant={variant}
      size={size}
      loading={pdf.isPending}
      onClick={(e) => {
        e.stopPropagation();
        pdf.mutate();
      }}
    >
      <DownloadIcon /> {label ?? t('portal.common.downloadPdf')}
    </Button>
  );
}

export function CardsSkeleton({ count = 4 }: { count?: number }) {
  const { t } = useTranslation();
  return (
    <div
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      role="status"
      aria-label={t('common.loading')}
    >
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-20 rounded-xl" />
      ))}
    </div>
  );
}

/** Label and value pairs for detail panels. */
export function Facts({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{i.label}</dt>
          <dd className="mt-0.5 truncate font-medium">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
