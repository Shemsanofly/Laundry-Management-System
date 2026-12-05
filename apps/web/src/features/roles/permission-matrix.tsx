import {
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  RESOURCES,
  type PermissionAction,
} from '@linenflow/shared';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

interface Props {
  value: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  /** Modules to show (staff roles hide `portal`, customer roles show only `portal`). */
  modules: readonly string[];
  readOnly?: boolean;
  /** Permissions the editor may not grant (privilege-escalation guard; enforced by the API). */
  isGrantable: (key: string) => boolean;
}

/**
 * Resource × action grid. Checking any action other than `view` also grants `view` (a user who
 * can edit orders must be able to see them); unchecking `view` clears the resource's other actions.
 */
export function PermissionMatrix({ value, onChange, modules, readOnly, isGrantable }: Props) {
  const { t } = useTranslation();
  const resources = RESOURCES.filter((r) => modules.includes(r.module));
  const actions = PERMISSION_ACTIONS.filter((a) =>
    resources.some((r) => (r.actions as readonly string[]).includes(a)),
  );

  const toggle = (resource: string, action: PermissionAction, on: boolean) => {
    const next = new Set(value);
    const key = `${resource}.${action}`;
    const res = RESOURCES.find((r) => r.key === resource);
    if (on) {
      next.add(key);
      if (
        action !== 'view' &&
        action !== 'view_assigned' &&
        (res?.actions as readonly string[]).includes('view') &&
        isGrantable(`${resource}.view`)
      )
        next.add(`${resource}.view`);
    } else {
      next.delete(key);
      if (action === 'view')
        for (const a of res?.actions ?? [])
          if (a !== 'view_assigned') next.delete(`${resource}.${a}`);
    }
    onChange(next);
  };

  const toggleRow = (resource: string, on: boolean) => {
    const next = new Set(value);
    const res = RESOURCES.find((r) => r.key === resource);
    for (const a of res?.actions ?? []) {
      const key = `${resource}.${a}`;
      if (on && isGrantable(key)) next.add(key);
      if (!on) next.delete(key);
    }
    onChange(next);
  };

  return (
    <div className="bg-card overflow-x-auto rounded-xl border xl:overflow-visible">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead className="bg-muted z-10 xl:sticky xl:top-14">
          <tr>
            <th
              scope="col"
              className="text-muted-foreground px-4 py-2.5 text-left text-xs font-medium"
            >
              {t('roles.matrix.resource')}
            </th>
            {actions.map((a) => (
              <th
                key={a}
                scope="col"
                className="text-muted-foreground w-24 px-2 py-2.5 text-center text-xs font-medium"
              >
                {t(`permissions.actions.${a}`)}
              </th>
            ))}
          </tr>
        </thead>
        {PERMISSION_MODULES.filter((m) => modules.includes(m)).map((module) => {
          const rows = resources.filter((r) => r.module === module);
          if (rows.length === 0) return null;
          return (
            <tbody key={module}>
              <tr>
                <th
                  colSpan={actions.length + 1}
                  scope="colgroup"
                  className="bg-muted/30 text-muted-foreground border-t px-4 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide"
                >
                  {t(`permissions.modules.${module}`)}
                </th>
              </tr>
              {rows.map((r) => {
                const keys = r.actions.map((a) => `${r.key}.${a}`);
                const held = keys.filter((k) => value.has(k)).length;
                const label = t(`permissions.resources.${r.key}`);
                return (
                  <tr key={r.key} className="hover:bg-muted/30 border-t transition-colors">
                    <th scope="row" className="px-4 py-2 text-left font-normal">
                      <label
                        className={cn(
                          'flex items-center gap-2.5',
                          readOnly ? 'cursor-default' : 'cursor-pointer',
                        )}
                      >
                        <Checkbox
                          disabled={readOnly}
                          aria-label={t('roles.matrix.toggleAll', { resource: label })}
                          checked={held === keys.length ? true : held > 0 ? 'indeterminate' : false}
                          onCheckedChange={(on) => toggleRow(r.key, on === true)}
                        />
                        <span className="font-medium">{label}</span>
                      </label>
                    </th>
                    {actions.map((a) => {
                      if (!(r.actions as readonly string[]).includes(a))
                        return (
                          <td key={a} aria-hidden className="text-muted-foreground/40 text-center">
                            ·
                          </td>
                        );
                      const key = `${r.key}.${a}`;
                      const checked = value.has(key);
                      const locked = !checked && !isGrantable(key);
                      return (
                        <td key={a} className="px-2 py-2 text-center">
                          <Checkbox
                            className="mx-auto"
                            disabled={readOnly || locked}
                            checked={checked}
                            title={locked ? t('roles.matrix.cannotGrant') : undefined}
                            aria-label={`${label}: ${t(`permissions.actions.${a}`)}`}
                            onCheckedChange={(on) => toggle(r.key, a, on === true)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

export function usePermissionSet(initial: readonly string[] | undefined) {
  const [set, setSet] = React.useState<Set<string>>(() => new Set(initial));
  React.useEffect(() => setSet(new Set(initial)), [initial]);
  return [set, setSet] as const;
}
