import * as React from 'react';
import { Label } from '@/components/ui/label';
import { localizeMessage } from '@/lib/messages';
import { cn } from '@/lib/utils';

export interface FieldControlProps {
  id: string;
  'aria-invalid': true | undefined;
  'aria-describedby': string | undefined;
}

/**
 * Label + control + hint/error, wired for accessibility (aria-invalid, aria-describedby).
 * Pass the control as the only child, or a render function when the control is nested
 * (e.g. an input with buttons, or a Select rendered through a react-hook-form Controller).
 */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  required,
  className,
  children,
}: {
  label: React.ReactNode;
  htmlFor: string;
  error?: string;
  hint?: React.ReactNode;
  required?: boolean;
  className?: string;
  children:
    React.ReactElement<Record<string, unknown>> | ((control: FieldControlProps) => React.ReactNode);
}) {
  const describedBy = error ? `${htmlFor}-error` : hint ? `${htmlFor}-hint` : undefined;
  const control: FieldControlProps = {
    id: htmlFor,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
  };
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {required && (
          <span className="text-destructive" aria-hidden>
            *
          </span>
        )}
      </Label>
      {typeof children === 'function'
        ? children(control)
        : React.cloneElement(children, { ...control })}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-destructive text-xs">
          {/* Schema and server messages are English; show them in the reader's language. */}
          {localizeMessage(error)}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
