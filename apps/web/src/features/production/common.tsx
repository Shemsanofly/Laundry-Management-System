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
import { cn } from '@/lib/utils';
import type { BranchOption } from './queries';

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
              {session?.user.allBranches ? t('production.allBranches') : t('production.myBranches')}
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
export function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium">{children}</dd>
    </div>
  );
}
