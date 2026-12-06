import type { EmployeeDto, ShiftStatus } from '@linenflow/shared';
import { AlertTriangleIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { FieldControlProps } from '@/components/common/form-field';
import { ALL, useBranchOptions } from './queries';

export function EmployeeStatusBadge({ status }: { status: EmployeeDto['status'] }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === 'ACTIVE' ? 'success' : 'secondary'}>
      {t(`people.employeeStatus.${status}`)}
    </Badge>
  );
}

const SHIFT_VARIANT: Record<
  ShiftStatus,
  'info' | 'default' | 'success' | 'warning' | 'destructive'
> = {
  UPCOMING: 'info',
  IN_PROGRESS: 'default',
  ATTENDED: 'success',
  LATE: 'warning',
  ABSENT: 'destructive',
};

export function ShiftStatusBadge({
  status,
  lateMinutes,
}: {
  status: ShiftStatus;
  lateMinutes?: number | null;
}) {
  const { t } = useTranslation();
  return (
    <Badge variant={SHIFT_VARIANT[status]}>
      {status === 'LATE' && lateMinutes != null
        ? t('people.shiftStatusLate', { minutes: lateMinutes })
        : t(`people.shiftStatus.${status}`)}
    </Badge>
  );
}

/** A conflict reported by the API (overlap, already clocked in…), shown inside the dialog. */
export function ConflictAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="border-destructive/30 bg-destructive/5 text-destructive flex gap-2 rounded-lg border p-3 text-sm"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>{message}</p>
    </div>
  );
}

/** Branch filter for list pages; hidden when the user cannot list branches or has only one. */
export function BranchFilter({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const branches = useBranchOptions();
  if (branches.length < 2) return null;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className ?? 'lg:w-44'} aria-label={t('people.fields.branch')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('people.anyBranch')}</SelectItem>
        {branches.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Employee picker for forms (render inside a `Field` render function). */
export function EmployeeSelect({
  control,
  employees,
  value,
  onChange,
  disabled,
  isDisabled,
}: {
  control?: FieldControlProps;
  employees: EmployeeDto[] | undefined;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  /** Greys out individual employees (e.g. already clocked in). */
  isDisabled?: (e: EmployeeDto) => string | null;
}) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger {...control}>
        <SelectValue placeholder={t('people.chooseEmployee')} />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {(employees ?? []).map((e) => {
          const reason = isDisabled?.(e) ?? null;
          return (
            <SelectItem key={e.id} value={e.id} disabled={Boolean(reason)}>
              {e.name}
              <span className="text-muted-foreground ml-1.5 text-xs">
                {reason ?? `${e.employeeNumber} · ${e.branch.code}`}
              </span>
            </SelectItem>
          );
        })}
        {employees && !employees.length && (
          <p className="text-muted-foreground px-2 py-1.5 text-sm">
            {t('people.noActiveEmployees')}
          </p>
        )}
      </SelectContent>
    </Select>
  );
}
