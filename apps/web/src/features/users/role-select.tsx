import { useTranslation } from 'react-i18next';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { FieldControlProps } from '@/components/common/form-field';
import { useAuth } from '@/features/auth/auth-context';
import type { RoleDto } from '@/lib/types';

/**
 * Lists staff roles the current user may assign (UI hint only; the API enforces the same rule:
 * non-owners cannot assign roles holding permissions they lack).
 */
export function RoleSelect({
  roles,
  value,
  onChange,
  control,
}: {
  roles: RoleDto[];
  value: string;
  onChange: (v: string) => void;
  control?: FieldControlProps;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const mine = new Set(session?.user.permissions ?? []);
  const isOwner = session?.user.role.key === 'owner';
  const assignable = roles.filter(
    (r) =>
      r.audience === 'STAFF' &&
      (isOwner || (!r.isProtected && r.permissions.every((p) => mine.has(p as never)))),
  );
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger {...control}>
        <SelectValue placeholder={t('users.selectRole')} />
      </SelectTrigger>
      <SelectContent>
        {assignable.map((r) => (
          <SelectItem key={r.id} value={r.id}>
            {r.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
