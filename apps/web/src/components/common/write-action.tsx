import * as React from 'react';
import { Hint } from '@/components/ui/tooltip';
import { useWriteAccess } from '@/features/auth/use-subscription';

/**
 * Wraps a create or edit button. While the workspace is read-only (inactive subscription) the
 * button is disabled and a tooltip says why. The API refuses the write anyway with
 * 402 SUBSCRIPTION_INACTIVE; this only avoids a dead end.
 */
export function WriteAction({
  children,
}: {
  children: React.ReactElement<{ disabled?: boolean }>;
}) {
  const { readOnly, reason } = useWriteAccess();
  if (!readOnly) return children;
  return (
    <Hint label={reason}>
      {/* A disabled button gets no pointer events, so the wrapper carries the tooltip. */}
      <span tabIndex={0} className="inline-flex cursor-not-allowed rounded-md">
        {React.cloneElement(children, { disabled: true })}
      </span>
    </Hint>
  );
}
