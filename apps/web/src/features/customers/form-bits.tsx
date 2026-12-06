/** Small form helpers shared by the customer and catalog screens. */
import * as React from 'react';
import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** A labelled switch bound to a boolean form field. */
export function ToggleRow<T extends FieldValues>({
  control,
  name,
  label,
  hint,
  disabled,
  className,
}: {
  control: Control<T>;
  name: Path<T>;
  label: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = React.useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div
          className={cn('flex items-center justify-between gap-4 rounded-md border p-3', className)}
        >
          <label htmlFor={id} className="min-w-0">
            <span className="block text-sm font-medium">{label}</span>
            {hint && <span className="text-muted-foreground block text-xs">{hint}</span>}
          </label>
          <Switch
            id={id}
            checked={Boolean(field.value)}
            onCheckedChange={field.onChange}
            disabled={disabled}
          />
        </div>
      )}
    />
  );
}

/** A definition list row for read-only details. */
export function Detail({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}
