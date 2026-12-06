import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/features/auth/auth-context';
import type { BranchOption } from './queries';

/** Current time, refreshed every `ms` (elapsed timers on running batches). */
export function useNow(ms = 30_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export function minutesSince(iso: string | null, now: number): number | null {
  return iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)) : null;
}

/** "1 h 25 min" / "40 min" */
export function useDuration() {
  const { t } = useTranslation();
  return React.useCallback(
    (minutes: number | null | undefined) => {
      if (minutes == null) return '—';
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return h ? t('production.duration.hm', { h, m }) : t('production.duration.m', { m });
    },
    [t],
  );
}

/** Branch filter shown when the user works at more than one branch. */
export function BranchSelect({
  id,
  value,
  onChange,
  options,
  allowAll = true,
  className,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  options: BranchOption[];
  allowAll?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  if (options.length < 2 && allowAll) return null;
  return (
    <div className={className ?? 'grid gap-1.5'}>
      <Label htmlFor={id}>{t('production.branch')}</Label>
      <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? '' : v)}>
        <SelectTrigger id={id} className="w-48">
          <SelectValue placeholder={t('production.chooseBranch')} />
        </SelectTrigger>
        <SelectContent>
          {allowAll && (
            <SelectItem value="all">
              {session?.user.allBranches
                ? t('production.allBranches')
                : t('production.myBranches')}
            </SelectItem>
          )}
          {options.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Small labelled value used in detail cards. */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/** Parses a decimal string field; empty → undefined. */
export const optionalDecimal = (v: string) => (v.trim() === '' ? undefined : v.trim());
