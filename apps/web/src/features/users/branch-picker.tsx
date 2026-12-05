import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import type { BranchDto } from '@/lib/types';

/** Multi-select of branches. An empty selection means "all branches" (unrestricted). */
export function BranchPicker({
  branches,
  value,
  onChange,
  allowAll,
}: {
  branches: BranchDto[];
  value: string[];
  onChange: (v: string[]) => void;
  allowAll: boolean;
}) {
  const { t } = useTranslation();
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...value, id] : value.filter((v) => v !== id));
  return (
    <fieldset className="grid gap-2 rounded-md border p-3">
      <legend className="px-1 text-[13px] font-medium">{t('users.fields.branches')}</legend>
      {allowAll && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={value.length === 0} onCheckedChange={(on) => on && onChange([])} />
          <span>{t('users.allBranches')}</span>
          <span className="text-muted-foreground text-xs">— {t('users.allBranchesHint')}</span>
        </label>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {branches.map((b) => (
          <Label key={b.id} className="font-normal">
            <Checkbox
              checked={value.includes(b.id)}
              onCheckedChange={(on) => toggle(b.id, Boolean(on))}
            />
            <span className="truncate">{b.name}</span>
            <span className="text-muted-foreground text-xs">{b.code}</span>
          </Label>
        ))}
      </div>
    </fieldset>
  );
}
