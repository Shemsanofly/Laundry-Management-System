import { Tabs as TabsPrimitive } from 'radix-ui';
import * as React from 'react';
import { cn } from '@/lib/utils';

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'bg-muted text-muted-foreground inline-flex h-9 items-center gap-1 rounded-lg p-1',
        className,
      )}
      {...props}
    />
  );
}
export function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'focus-visible:ring-ring/40 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium outline-none transition focus-visible:ring-[3px] disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
export function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('outline-none', className)} {...props} />;
}

/**
 * Looks like tabs, behaves as a group of toggle buttons (`aria-pressed`). Use it to filter or
 * switch the view of one area of the page; use `Tabs` with `TabsContent` when each tab has its own
 * panel. Tabs without panels point `aria-controls` at elements that do not exist.
 */
const FilterTabsContext = React.createContext<{
  value: string;
  onValueChange: (value: string) => void;
} | null>(null);

export function FilterTabs({
  value,
  onValueChange,
  children,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const ctx = React.useMemo(() => ({ value, onValueChange }), [value, onValueChange]);
  return (
    <FilterTabsContext.Provider value={ctx}>
      {className ? <div className={className}>{children}</div> : children}
    </FilterTabsContext.Provider>
  );
}

export function FilterTabsList({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      role="group"
      className={cn(
        'bg-muted text-muted-foreground inline-flex h-9 items-center gap-1 rounded-lg p-1',
        className,
      )}
      {...props}
    />
  );
}

export function FilterTabsTrigger({
  value,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'value'> & { value: string }) {
  const ctx = React.useContext(FilterTabsContext);
  if (!ctx) throw new Error('FilterTabsTrigger must be inside FilterTabs');
  const active = ctx.value === value;
  return (
    <button
      type="button"
      aria-pressed={active}
      data-state={active ? 'active' : 'inactive'}
      onClick={() => ctx.onValueChange(value)}
      className={cn(
        'focus-visible:ring-ring/40 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium outline-none transition focus-visible:ring-[3px] disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
